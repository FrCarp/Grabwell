# Grabwell privacy policy

*Last updated: 19 December 2026*

Grabwell is a download manager that runs on your own PC. It has no accounts, no analytics and no tracking, and the
people who make it receive no information about you or your downloads.

## What stays on your PC

Grabwell keeps these in the folder `.grabwell` in your user folder:

- your settings and your download list (names, addresses, folders, progress)
- an error log
- login cookies for downloads that need them. They are encrypted with Windows' own protection (DPAPI) and deleted when
  the download finishes.

Delete a download from the list, or delete the folder, to remove this information.

## What is sent over the internet

- **The sites you download from** receive the request for the file, as they would from your browser: your IP address,
  the address of the page it came from, and that site's own cookies if the download needs a login.
- **GitHub**, once a day, if the sponsor cards are switched on: Grabwell fetches a short text file that says
  what the cards show. The request contains nothing about you or your downloads. Like any web server, GitHub sees your
  IP address ([GitHub's privacy statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement)).
- **YouTube and other video sites**, only if you turn on the yt-dlp add-on and give Grabwell a link to them.

## The sponsor cards

There are two small cards: one in the sidebar, and one in the details panel that appears for up to five minutes every
three hours. They may show a sponsor, and are then marked "Sponsored". Everyone sees the same cards: they aren't based on your
interests, and Grabwell doesn't count views or clicks. If you click one, your browser opens the sponsor's website, whose
own privacy policy applies. Switch both cards off in Options → General.

## The browser extension

The optional extension sends downloads, video addresses and the cookies they need to Grabwell on your own PC
(`127.0.0.1`), after you allow it once. It sends nothing to anyone else.

## Children

Grabwell is a general tool, isn't aimed at children, and doesn't knowingly collect anyone's personal information.

## Changes and questions

Changes to this policy are published on this page. For questions, open an issue at
<https://github.com/FrCarp/Grabwell/issues>.
