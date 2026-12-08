# Exporting a case

A case archive is one `.zip` file holding everything about a case, for when it leaves Midden: handing it over at the end of an engagement, keeping it after the case is closed, or giving it to someone who doesn't use Midden. Whoever opens it later needs nothing but a web browser.

## Export a case

On a server, open **Cases** and press **Export** on the case's row. You don't need to open the case first. In the standalone `.html` file, open **⋯** and choose **Case archive (.zip)**.

The dialog shows what will go in: the number of events and hosts, how many evidence files there are and their total size, the scans, and the change history. Then:

- **Include dangerous files** appears if anyone flagged evidence as dangerous. It's off by default. See [Dangerous files](#dangerous-files).
- **Style** sets the look of the archive's page: **Cyberpunk**, the app's dark look, or **Print-friendly**, black on white. It's the same choice as the PDF download, and Midden remembers it.
- **Export** builds the archive in your browser and downloads it. A progress bar shows each file as it's added, and **Cancel** stops it.

Anyone who can read a case can export it, because they can already download each of its files.

## What's in it

The zip has one folder named after the case, such as `IR-2026-0142 Operation Glasshouse/`:

| File             | What it is                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `index.html`     | The whole case on one page. Open it in any browser.                                                    |
| `case.json`      | The full case file, the same as **Case file (.json)**. Midden can open it again.                       |
| `timeline.csv`   | Every event, oldest first.                                                                             |
| `indicators.csv` | Every indicator, with how often and where it was seen.                                                 |
| `history.csv`    | Every change to the case: when, who, what in plain words, and the change itself.                       |
| `evidence/`      | The evidence files exactly as uploaded, each named by the start of its SHA-256 and its original name.  |
| `scans/`         | The nmap files exactly as uploaded.                                                                    |
| `SHA256SUMS`     | A SHA-256 checksum for every other file.                                                               |
| `README.txt`     | What each file is, who exported the case and when, and the hashes of any evidence that isn't included. |

The standalone file keeps no evidence files, no original scan files and no history. Its archive has the page, the case file, the CSVs and the checksums, and the README lists the evidence by name and hash.

An archive is a snapshot. The page and the README say who exported it and when, and on a server the number of the last change it includes, so you can tell two archives of the same case apart.

## Reading `index.html`

The page opens with the case details and a contents list, then:

1. **The report,** exactly as the [PDF](report.md#downloading-a-pdf) has it, with the same sections in the same order.
2. **All events,** each with every field: times in UTC and the source system's own time, host, account, tactic and technique, indicator, command, notes and attached files.
3. **All hosts,** with their details, the events on each, and the moves made from it.
4. **Indicators,** each with every event that saw it.
5. **ATT&CK techniques,** by tactic, each with its events.
6. **Evidence,** each file with its hashes, its note, what it's attached to, and a preview if it's a picture.
7. **Scans,** and **Files in this archive**.

Everything is linked. A host or event named in the report leads to its full entry. An event leads to its host, its indicator and its files, and a host leads to its events. The browser's **Back** button returns you to where you were, and the entry you jumped to is highlighted. **↑ Contents** next to each heading goes back to the top.

The page has no scripts and loads nothing from the internet. Pictures come from the `evidence/` folder next to it, so keep the folder together. It's safe to open from an email or a file share.

Print it from the browser for a paper copy. The cover and contents each get their own page, every part starts on a new page, and entries aren't split across pages.

## Checking it

To check that no file has changed since the export, run this from inside the archive's folder:

```bash
sha256sum -c SHA256SUMS
```

On macOS, use `shasum -a 256 -c SHA256SUMS`.

While exporting, Midden also checks each evidence file and scan against the SHA-256 recorded when it was uploaded. If one doesn't match, the export warns you, and the README lists the file under **Warnings**.

## Dangerous files

Evidence flagged as dangerous, such as a malware sample or a weaponised document, is left out unless you tick **Include dangerous files**. If you leave it out, the README and the page list each file by name and hash, marked as not included.

If you include them, each one goes in its own zip, encrypted with the password `infected`, exactly as Midden serves it when you download it on its own. A double-click can't run it, and antivirus software won't quarantine the archive. `SHA256SUMS` has the hashes of those zips, and the README also gives each sample's own hash.

## Agent drafts

Report text that an AI agent wrote and nobody has accepted yet is still included, marked as not reviewed, the same as in the PDF. The contents list shows a **draft** badge next to it. See [Agent drafts](report.md#agent-drafts).

## Opening it in Midden again

`case.json` is an ordinary case file. Open it in the standalone app, or use **Merge a case file into this case** on a server. That brings back the events, hosts, report and the rest, but not the evidence or scan files. Importing those back from an archive isn't supported yet.

## Handling archives

An archive is a copy of the whole case outside Midden, so Midden's access controls no longer apply to it. That includes restricted cases. Store and send it under the same handling rules as the case's classification, which the page shows at the top.

## Limits

- The archive is built in your browser, which downloads every file once. As a guide, a case with 5,000 events and 300 MB of evidence exported in about two seconds on a laptop, against a server on the same machine. Over a network, the download takes longer.
- An archive can't be larger than 4 GB, or hold more than 65,535 files.
- Files are stored, not compressed. Most evidence is already compressed, and this keeps the export quick.
