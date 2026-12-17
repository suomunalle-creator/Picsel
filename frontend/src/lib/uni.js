// "Uni" (dream) mode: dim ghost levels in the street view. Activated only at the concierge.
const KEY = "picsel-uni";
export const isUni = () => {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
export const setUni = (on) => {
  try {
    if (on) window.localStorage.setItem(KEY, "1");
    else window.localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the dream just does not stay on */
  }
};
