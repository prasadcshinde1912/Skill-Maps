// Synthetic only. Reserved domain, invented labels and test points. No network.
export const origin = "https://synthetic.invalid";
export const input = { skill: "Design", center: [73.857, 18.52], radius: 2000 };
export const venue = {
  id: "00000000-0000-4000-8000-000000000001",
  verified_public: true,
  name: "Synthetic library",
  kind: "library",
  point: [73.859, 18.52],
};
export const row = {
  expert_id: "00000000-0000-4000-8000-000000000002",
  display_name: "Synthetic expert",
  profile_url: origin + "/expert/00000000-0000-4000-8000-000000000002",
  distance_m: 200,
  subject_names: ["Design", "चित्रकला"],
  offers_offline: true,
  discovery_opt_in: true,
  venue_id: venue.id,
};
export const fixture = { venues: [venue], listings: [row] };
