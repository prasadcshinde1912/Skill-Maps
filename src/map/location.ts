export function locationError(code: number) {
  if (code === 1) return "Location blocked. Allow location for this site in browser and device settings before retrying.";
  if (code === 3) return "Location timed out. Move to an open area or try again.";
  return "Location unavailable. Check device location services or enter coordinates.";
}

export function locate(): Promise<GeolocationPosition> {
  if (!window.isSecureContext || !navigator.geolocation)
    return Promise.reject(new Error("Location needs a supported browser on HTTPS or localhost."));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, e => reject(new Error(locationError(e.code))),
      {timeout:12000, maximumAge:0, enableHighAccuracy:true});
  });
}
