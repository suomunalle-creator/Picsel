// Liikennevalo: every player always shows one of three lights.
export const LIGHTS = {
  green: { color: "#39ff14", label: "VIHREÄ", text: "Avoin kaikelle" },
  yellow: { color: "#faff00", label: "KELTAINEN", text: "Kiinnostunut" },
  red: { color: "#ff073a", label: "PUNAINEN", text: "Älä mitään" },
};
export const ORDER = ["green", "yellow", "red"];
export const lightColor = (l) => (LIGHTS[l] || LIGHTS.green).color;

// Red always starts the clock towards emptying the pixel: Picsel is for being social, not for shutting
// yourself in.
export const RED_NOTE = "Picsel on sosiaalinen paikka, ei paikka sulkeutua. Punainen k\u00e4ynnist\u00e4\u00e4 aina kellon kohti pikselisi tyhjent\u00e4mist\u00e4: 28 p\u00e4iv\u00e4n p\u00e4\u00e4st\u00e4 pikseli ja kaikki sen tiedot poistetaan, eik\u00e4 samalla puhelinnumerolla voi en\u00e4\u00e4 koskaan liitty\u00e4.";

export const LightPicker = ({ value, onPick, disabled }) => (
  <div className="light-picker" role="radiogroup" aria-label="Liikennevalo" data-testid="light-picker">
    {ORDER.map((k) => (
      <button key={k} type="button" role="radio" aria-checked={value === k} disabled={disabled}
        className={`light-opt${value === k ? " on" : ""}`} style={{ "--l": LIGHTS[k].color }}
        onClick={() => onPick(k)} data-testid={`light-${k}`}>
        <span className="light-dot" />
        <span className="light-text">{LIGHTS[k].text}</span>
      </button>
    ))}
    {value === "red" && <p className="red-note" data-testid="red-note">{RED_NOTE}</p>}
  </div>
);
