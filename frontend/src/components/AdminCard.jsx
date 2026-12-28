import { Shell, Title } from "./Cards";

// Everything only the admin can do, gathered behind one menu item.
export const AdminCard = ({ onClose, onApps, onWordPot, onReports, onRadio }) => (
  <Shell title={<Title text="YLLÄPITO" />} onClose={onClose}>
    <div data-testid="admin-card">
      <button type="button" className="px-btn big" onClick={onApps} data-testid="admin-apps">EL HOTIN LUVAT</button>
      <button type="button" className="px-btn big" onClick={onWordPot} data-testid="admin-wordpot">SANAPELIN SANA</button>
      <button type="button" className="px-btn big" onClick={onReports} data-testid="admin-reports">PIC&amp;SELIN ILMIANNOT</button>
      <button type="button" className="px-btn big" onClick={onRadio} data-testid="admin-radio">RADION VIESTIT</button>
    </div>
  </Shell>
);
