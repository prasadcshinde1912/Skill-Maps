import { LegalLinks } from "../app/LegalLinks";
import { useEffect, useRef, useState, useEffectEvent } from "react";
import { Bookmark, Milestone, Pencil, Star, Trash2, X } from "lucide-react";
import { gsap } from "gsap";
import type { Place } from "../map/navigation";
import "./saved.css";

export type Favorite = Place & { id: string };
type Collection = { places: Favorite[]; stamp: string; expiresAt: string };
type Action = "list" | "save" | "rename" | "remove";
type Props = {
  stopLabel: string;
  selection: Place | null;
  close: () => void;
  login: () => void;
  open: (place: Favorite, direct: boolean) => void;
  session: (stamp: string, expiresAt: string) => boolean;
  expired: () => void;
  changed: (id: string, newValue?: Favorite) => void;
};
const same = (a: Place, b: Place) =>
  a.point.every((n, i) => Math.round(n * 1e6) === Math.round(b.point[i] * 1e6));

export default function Drawer({
  stopLabel,
  selection,
  close,
  login,
  open,
  session,
  expired,
  changed,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const request = useRef<AbortController | null>(null);
  const [collection, setCollection] = useState<Collection>();
  const [busy, setBusy] = useState(true);
  const [message, say] = useState("");
  const [guest, setGuest] = useState(false);
  const [edit, setEdit] = useState<{ action: "save" | "rename" | "remove"; place: Place; id?: string }>();
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function dismiss() {
    dialog.current?.close();
    close();
  }
  function begin(action: "save" | "rename" | "remove", place: Place, id?: string) {
    say("");
    setEdit({ action, place, id });
    setName(place.name === "Selected point" ? "Dropped pin" : place.name.slice(0, 100));
  }
  function finish() {
    setEdit(undefined);
    setName("");
    title.current?.focus();
  }
  async function send(action: Action) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    say("");
    try {
      const payload =
        action === "list"
          ? { action }
          : {
              action,
              stamp: collection?.stamp,
              id: edit?.id,
              name: action !== "remove" ? name.trim() : undefined,
              ...(action === "save"
                ? {
                    address: selection?.address,
                    point: selection?.point,
                    approximate: !!selection?.approximate,
                  }
                : {}),
            };
      const result = await fetch("/api/favorites", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      });
      const data = await result.json();
      if (controller.signal.aborted) return;
      if (result.status === 401 || result.status === 403) {
        setCollection(undefined);
        finish();
        setGuest(true);
        expired();
        return;
      }
      if (!result.ok) {
        if (result.status === 404) {
          finish();
          setCollection(undefined);
        }
        say(
          result.status === 400
            ? "Check the name and location."
            : result.status === 429
              ? "Too many requests. Wait a few seconds and retry."
              : data.error === "duplicate"
                ? "This point is already in Favorites."
                : data.error === "full"
                  ? "Favorites is full. Remove a place to save another."
                  : data.error === "unconfigured"
                    ? "Accounts aren’t configured here. You can still explore the map."
                    : result.status === 404
                      ? "This favorite is no longer available."
                      : "Favorites unavailable. Please try again.",
        );
        return;
      }
      const next: Collection = data;
      if (!session(next.stamp, next.expiresAt)) return;
      setCollection(next);
      if (action === "list" && selection && !saved) {
        if (next.places.some((p) => same(p, selection))) say("Already in Favorites.");
        else if (next.places.length >= 50) say("Remove a place to make room in Favorites.");
        else begin("save", selection);
      } else if (action !== "list") {
        const updated = next.places.find((p) =>
          action === "save" ? !!selection && same(p, selection) : p.id === edit?.id,
        );
        if (action === "save") setSaved(true);
        changed(edit?.id ?? "", updated);
        finish();
        say(
          action === "remove"
            ? "Removed from Favorites."
            : action === "save"
              ? "Saved to Favorites."
              : "Name updated.",
        );
      }
    } catch {
      if (!controller.signal.aborted) say("Couldn’t reach Favorites. Check your connection and try again.");
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  const load = useEffectEvent(() => {
    void send("list");
  });
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    title.current?.focus();
    const mobile = matchMedia("(max-width: 620px)").matches;
    const tween = matchMedia("(prefers-reduced-motion: reduce)").matches
      ? null
      : gsap.fromTo(
          panel,
          { x: mobile ? 0 : 16, y: mobile ? 16 : 0, opacity: 0.35 },
          { x: 0, y: 0, opacity: 1, duration: 0.2, ease: "power2.out", clearProps: "opacity,transform" },
        );
    queueMicrotask(() => {
      if (panel.open) load();
    });
    return () => {
      tween?.kill();
      request.current?.abort();
      request.current = null;
      panel.close();
    };
  }, []);
  useEffect(() => {
    if (edit) {
      input.current?.focus();
      input.current?.select();
    }
  }, [edit]);
  const places = collection?.places ?? [];
  return (
    <dialog
      ref={dialog}
      className="saved"
      aria-labelledby="saved-title"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <div className="saved-heading">
        <span className="saved-mark">
          <Bookmark size={23} />
        </span>
        <div>
          <h2 id="saved-title" ref={title} tabIndex={-1}>
            Saved places
          </h2>
          <small>Linked to your account</small>
        </div>
        <button aria-label="Close saved places" onClick={dismiss}>
          <X size={22} />
        </button>
      </div>
      <div className="saved-content">
        <div className="saved-label">
          <Star size={17} fill="currentColor" /> Favorites {collection && <small>{places.length} / 50</small>}
        </div>
        <div className="data-notice">
          {edit?.action === "save"
            ? "Saving stores this name, address and coordinates in your account. Cancel to leave this place unsaved."
            : "Saved places can include precise coordinates. Remove an entry to delete it from your account. Backups may retain copies."}
          <LegalLinks />
        </div>
        <div role="status">
          {busy ? <p>One moment…</p> : message && <p className="saved-note">{message}</p>}
        </div>
        {guest ? (
          <section>
            <h3>Take your places with you</h3>
            <p>Sign in to save places and pins, then come back for directions.</p>
            <button
              className="accent"
              onClick={() => {
                dialog.current?.close();
                login();
              }}
            >
              Sign in
            </button>
          </section>
        ) : !collection ? (
          !busy && (
            <button className="accent" onClick={() => send("list")}>
              Retry
            </button>
          )
        ) : edit ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy) void send(edit.action);
            }}
          >
            <h3>
              {edit.action === "remove"
                ? "Remove from Favorites?"
                : edit.action === "rename"
                  ? "Rename favorite"
                  : "Save this place"}
            </h3>
            <p>
              <strong>{edit.place.name}</strong>
              <br />
              {edit.place.approximate && "Approximate match · "}
              {edit.place.address}
            </p>
            {edit.action !== "remove" && (
              <label>
                Place name
                <input
                  ref={input}
                  value={name}
                  required
                  maxLength={100}
                  autoComplete="off"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
            )}
            <div className="saved-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  finish();
                  say("");
                }}
              >
                Cancel
              </button>
              <button
                className={edit.action === "remove" ? "danger" : "accent"}
                disabled={busy || (edit.action !== "remove" && !name.trim())}
              >
                {edit.action === "save" ? "Save favorite" : edit.action === "remove" ? "Remove" : "Save name"}
              </button>
            </div>
          </form>
        ) : places.length === 0 ? (
          <section>
            <div className="saved-empty">
              <Star size={30} />
            </div>
            <h3>Your first favorite</h3>
            <p>Search for a place or drop a pin on the map. Select the star to save it here.</p>
            <button className="accent" onClick={dismiss}>
              Explore map
            </button>
          </section>
        ) : (
          <ul>
            {places.map((place) => (
              <li key={place.id}>
                <button
                  className="saved-open"
                  onClick={() => {
                    dialog.current?.close();
                    open(place, false);
                  }}
                  aria-label={"Open " + place.name + " on map"}
                >
                  <strong>{place.name}</strong>
                  <small>
                    {place.approximate && "Approximate match · "}
                    {place.address || place.point.slice().reverse().join(", ")}
                  </small>
                </button>
                <div className="saved-actions">
                  <button
                    onClick={() => {
                      dialog.current?.close();
                      open(place, true);
                    }}
                  >
                    <Milestone size={17} />
                    {stopLabel}
                  </button>
                  <button
                    aria-label={"Rename " + place.name}
                    title="Rename"
                    onClick={() => begin("rename", place, place.id)}
                  >
                    <Pencil size={17} />
                  </button>
                  <button
                    aria-label={"Remove " + place.name}
                    title="Remove"
                    onClick={() => begin("remove", place, place.id)}
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}
