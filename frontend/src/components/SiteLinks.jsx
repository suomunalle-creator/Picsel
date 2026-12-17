// About, contact and legal pages (served by the server, not the app) and a mailto link.
// The same links are in public/index.html, so they exist before and without JavaScript too.
export const CONTACT_EMAIL = "suomunalle@suomunalle.uno";

export const SiteLinks = () => (
  <nav className="site-links" aria-label="Tietoa Picselistä" data-testid="site-links">
    <a href="/about">Tietoa</a>
    <a href="/contact">Yhteystiedot</a>
    <a href="/terms">Käyttöehdot</a>
    <a href="/privacy">Tietosuoja</a>
    <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
  </nav>
);
