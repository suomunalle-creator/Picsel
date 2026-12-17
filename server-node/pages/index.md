---
title: Picsel – tutustumispeli pikselilaudalla
description: Picsel on suomenkielinen tekstipohjainen tutustumispeli selaimessa. Jokainen pelaaja on yksi pikseli 240 × 240 ruudun laudalla.
updated: 2026-12-15
---
# Picsel

> Picsel on suomenkielinen tekstipohjainen tutustumispeli selaimessa (PWA). Jokainen pelaaja on yksi pikseli 240 × 240 ruudun laudalla, joten laudalle mahtuu 57 600 pelaajaa. Peli on maksuton.

Pelaa osoitteessa [picsel.suomunalle.uno](https://picsel.suomunalle.uno/). Peli vaatii JavaScriptin.

## Miten peli toimii

- Liittyessä pelaaja antaa itselleen nimen ja pikselilleen teeman. Teemasta tulee aihe pinolle, joka pikseliin kasvaa.
- Liittyessä voi kuvata yhden esineen ympäriltään tuliaiseksi conciergelle. Samalla kuvalla pääsee myöhemmin takaisin omaan pikseliinsä.
- Jokaisella on yksi pikseli. Peliin pääsee toisen pelaajan kautta: uusi pikseli aukeaa, kun joku jo pelaava skannaa uuden pelaajan QR-koodin kasvokkain. Kukin voi päästää sisään kolme uutta pelaajaa pelikuukaudessa.
- Jokainen saa oman QR-avaimen. Näyttämällä sen pääsee takaisin omaan pikseliinsä millä laitteella tahansa.
- Yhteys syntyy vain, kun molemmat hyväksyvät. Silloin voi avata kahdenkeskisen kopin.
- Kopista tulee laudalla pino. Pinon alin jäsen on sen pomo; kun pomo lähtee, seuraava nousee pomoksi.
- Kuiskaukset ovat lyhyitä viestejä, joita lähellä olevat lukevat. Picsel ei ole anonyymi: kirjoittajan nimi ja ruutu näkyvät.
- Liikennevalo kertoo, onko pelaaja avoin tutustumaan (vihreä), kiinnostunut (keltainen) vai ei halua yhteydenottoja (punainen).
- Oma pikseli on huone, johon voi tuoda kuvan esineestä oikeasta elämästä kerran pelipäivässä.
- Laudalla on myös ilmoitustaulu, kalenteri tapahtumille ja concierge, joka vastaa vain sille osoitettuihin viesteihin.

## Sivut

- [Tietoa Picselistä](https://picsel.suomunalle.uno/about): mikä Picsel on ja kuka sitä ylläpitää
- [Yhteystiedot](https://picsel.suomunalle.uno/contact): palaute, virheilmoitukset ja tietopyynnöt
- [Käyttöehdot](https://picsel.suomunalle.uno/terms): pelin säännöt ja vastuut
- [Tietosuojaseloste](https://picsel.suomunalle.uno/privacy): mitä tietoja peli tallentaa ja miksi

## Yhteystiedot

Sähköposti: [suomunalle@suomunalle.uno](mailto:suomunalle@suomunalle.uno)

## Agenteille

- [llms.txt](https://picsel.suomunalle.uno/llms.txt): tiivis kuvaus ja linkit
- MCP-palvelin (Streamable HTTP, vain luku): `https://picsel.suomunalle.uno/mcp`
- [MCP Server Card](https://picsel.suomunalle.uno/.well-known/mcp/server-card.json)
- Jokainen sivu on saatavilla Markdownina: lähetä otsake `Accept: text/markdown` tai lisää osoitteen loppuun `.md` (esimerkiksi [/about.md](https://picsel.suomunalle.uno/about.md)).
