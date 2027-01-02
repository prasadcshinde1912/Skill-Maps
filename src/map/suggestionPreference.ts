// Scope the stored preference to this provider; never override a previous opt-out.
export const suggestionPreferenceKey = "skillmap:autocomplete:geoapify:v1";
const changed = "skillmap:autocomplete-changed";
let sessionChoice: boolean | undefined;

export function suggestionsAllowed(): boolean {
  if (sessionChoice !== undefined) return sessionChoice;
  try {
    const choice = window.localStorage.getItem(suggestionPreferenceKey);
    return choice === null || choice === "enabled";
  }
  catch { return false; }
}

export function saveSuggestions(enabled: boolean) {
  try {
    window.localStorage.setItem(suggestionPreferenceKey, enabled ? "enabled" : "disabled");
    sessionChoice = undefined;
  } catch {
    // If persistence is unavailable, still respect the choice in this tab.
    sessionChoice = enabled;
  }
  window.dispatchEvent(new Event(changed));
}

export const suggestionsServerSnapshot = () => true;
export function subscribeSuggestions(update: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === suggestionPreferenceKey || event.key === null) {
      sessionChoice = undefined;
      update();
    }
  };
  window.addEventListener("storage", storage);
  window.addEventListener(changed, update);
  return () => {
    window.removeEventListener("storage", storage);
    window.removeEventListener(changed, update);
  };
}
