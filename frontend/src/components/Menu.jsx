// A drop-down of the top bar. `open` holds the id of the one menu that is open.
export const Menu = ({ id, label, open, setOpen, mark, children }) => (
  <div className="menu">
    <button type="button" className={`icon-btn${mark ? " waiting" : ""}`} aria-expanded={open === id}
      onClick={() => setOpen(open === id ? null : id)} data-testid={`menu-${id}`}>
      {label} <span aria-hidden="true">{"\u25be"}</span>
    </button>
    {open === id && (
      <>
        <button type="button" className="menu-back" aria-label="Close menu" onClick={() => setOpen(null)} />
        <div className="menu-list" onClick={() => setOpen(null)}>{children}</div>
      </>
    )}
  </div>
);

export const MenuItem = ({ icon, text, onClick, disabled, testid }) => (
  <button type="button" onClick={onClick} disabled={disabled} data-testid={testid}>{icon}<span>{text}</span></button>
);
