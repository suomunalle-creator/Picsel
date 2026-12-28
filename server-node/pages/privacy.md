---
title: Tietosuojaseloste
description: Mitä henkilötietoja Picsel käsittelee, miksi, kuka ne näkee, kauanko niitä säilytetään ja miten voit käyttää oikeuksiasi.
updated: 2026-12-27
---
# Tietosuojaseloste

## Rekisterinpitäjä

Picsel, [picsel.suomunalle.uno](https://picsel.suomunalle.uno/). Tietosuoja-asiat: [suomunalle@suomunalle.uno](mailto:suomunalle@suomunalle.uno).

## Mitä tietoja käsitellään

Liittyessä:

- nimi (enintään 16 merkkiä) ja pikselin teema
- sukupuoli, jos valitset sen
- liikennevalon tila
- tuliaiskuva (pienennetty PNG-kuva esineestä) sekä kuvasta laskettu 128-bittinen tunniste, jolla pääset myöhemmin takaisin pikseliisi
- kirjautumisavain, jonka näet QR-koodina, sekä uuden pikselin aktivointikoodi
- kuka pelaaja päästi sinut sisään ja milloin. Tieto ei näy muille pelaajille.
- puhelinnumerosi, kun puhelinvarmistus on käytössä. Numeroon lähetetään kertakäyttöinen koodi. Picsel ei tallenna numeroa sellaisenaan, vaan siitä salaisella avaimella lasketun tunnisteen (tiiviste). Muut pelaajat eivät näe numeroa eivätkä tunnistetta.

Pelatessa:

- kopin viestit, seinäkirjoitukset, kuiskaukset ja niiden vastaukset, ilmoitustaulun viestit ja kalenterimerkinnät
- radiohuoneen viestit: ne näkyvät muille ilman nimeä ja poistuvat vuorokauden kuluttua; ylläpito näkee lähettäjän tietokannasta ja voi poistaa viestin
- huoneeseesi tuomasi esinekuvat
- conciergelle lähettämäsi viestit ja ruutuarvaukset
- yhteydet, kutsut, koppien jäsenyydet ja Picselit-pisteet
- milloin olit viimeksi paikalla

Pic&sel-deittipaikassa (vain jos otat sen käyttöön, 18 vuotta täyttäneille):

- ikä, sukupuoli, ketä haet, paikkakunta ja esittely. Sukupuolesta ja hakutoiveesta voi päätellä seksuaalisen suuntautumisen, joten käsittely perustuu erikseen antamaasi suostumukseen.
- tykkäykset, ohitukset, estot, ilmiannot ja viestit
- ylläpidon mahdollinen varoitus tai sulkeminen, sen syyluokka ja oma vastineesi

Voit perua suostumuksen poistamalla Pic&sel-profiilin. Silloin profiili, tykkäykset ja viestit poistetaan. Estot (sekä tekemäsi että sinuun kohdistuvat), tekemäsi ilmiannot sekä sinua koskeva varoitus tai sulkeminen säilyvät, jottei niitä voi kiertää. Estot, varoitus ja sulkeminen poistuvat, kun koko pikseli poistetaan. Voimassa olevan varoituksen syyluokka näkyy niille, jotka näkevät profiilisi. Ilmiantajaa ja hänen tekstiään ei näytetä muille kuin ylläpidolle. Muut näkevät nimesi, mahdollisen kasvokuvasi, ikäsi, paikkakuntasi ja esittelysi, mutta eivät sitä, ketä haet. Mukana on merkittyjä tekoälyprofiileja, joiden vastaukset ovat automaattisia. Niitä ehdotetaan vain, jos valitset profiilissa ”Haluan tekoälyehdotuksia”. Viestit tallennetaan palvelimelle, ja ylläpito pääsee tietokantaan.

Teknisesti:

- IP-osoite, jota käytetään liittymisten ja muiden pyyntöjen määrän rajoittamiseen. Tieto poistuu automaattisesti noin kahden tunnin kuluttua.
- Istuntoeväste `picsel_session`, joka pitää sinut kirjautuneena 30 vuorokautta. Se on pelin toiminnan kannalta välttämätön.
- Selaimen paikalliseen muistiin tallentuu, missä ruuduissa olet käynyt. Tämä tieto ei lähde laitteeltasi.

Picsel ei käytä analytiikka- tai mainosevästeitä.

## Miksi tietoja käsitellään

- pelin tarjoaminen ja pelaajien välinen viestintä (käyttöehtojen mukainen palvelu)
- väärinkäytösten ja palvelun ylikuormituksen estäminen (oikeutettu etu)
- yksi pikseli per ihminen: puhelinnumeron tunnisteella estetään useat pikselit ja uudelleenliittyminen poiston jälkeen (oikeutettu etu)

## Kuka tiedot näkee

- Muut pelaajat näkevät nimesi, pikselisi teeman, liikennevalosi, ruutusi ja julkiset kirjoituksesi.
- Kopin viestit näkyvät vain kopin jäsenille.
- Tuliaiskuvat näkyvät conciergen varastossa pelin etusivulla kaikille.

Tietoja ei myydä eikä luovuteta markkinointiin.

## Palveluntarjoajat

- Hostinger: palvelin, jolla peli toimii.
- MongoDB-tietokanta, johon pelin tiedot tallennetaan.
- Twilio: lähettää kertakäyttöisen koodin tekstiviestinä puhelinnumeroosi, kun puhelinvarmistus on käytössä. Numero välittyy Twiliolle koodin lähettämistä ja tarkistamista varten.
- Google Fonts: selain lataa pelin fontit Googlen palvelimilta, jolloin IP-osoitteesi välittyy Googlelle.
- Tekoälypalvelu (Google Gemini tai Anthropic Claude), kun conciergen vastaukset ovat käytössä: conciergelle osoitetut viestit välitetään palvelulle vastauksen muodostamista varten.

Osa palveluntarjoajista voi käsitellä tietoja EU:n ja ETA:n ulkopuolella.

## Säilytys

- Jos liikennevalosi on punaisella yhteensä 28 vuorokautta, pikselisi ja siihen liittyvät tiedot poistetaan.
- Muuten tiedot säilyvät, kunnes pyydät niiden poistoa.
- Puhelinnumerosta laskettu tunniste säilyy myös pikselin poiston jälkeen, jotta samalla numerolla ei voi liittyä uudelleen. Siitä ei voi päätellä numeroa ilman Picselin salaista avainta.
- Tuliaiskuva jää conciergen varastoon myös pikselin poiston jälkeen. Voit pyytää sen poistoa erikseen.
- Pikseli, jota kukaan ei aktivoi seitsemässä vuorokaudessa, poistetaan tietoineen.
- Pyyntöjen rajoittamiseen käytetyt IP-osoitteet poistuvat noin kahdessa tunnissa.

## Oikeutesi

Sinulla on oikeus tarkastaa tietosi, pyytää niiden oikaisua tai poistoa, rajoittaa niiden käsittelyä, vastustaa käsittelyä ja saada tietosi siirrettävässä muodossa. Lähetä pyyntö osoitteeseen [suomunalle@suomunalle.uno](mailto:suomunalle@suomunalle.uno) ja kerro pelaajanimesi ja ruutusi.

Voit tehdä valituksen valvontaviranomaiselle: [tietosuojavaltuutetun toimisto](https://tietosuoja.fi/).
