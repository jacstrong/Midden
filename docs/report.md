# Writing the report

The **Report** tab assembles the case into a report you can download as a PDF or as Markdown. Part of it is generated from the case: an overview, key events, affected systems, the timeline, indicators and ATT&CK coverage. The rest you write yourself: the summary, and any sections you add, such as a root cause or recommendations.

Everyone who can edit the case can edit the report. Viewers see it without the editing controls.

## Sections

- **Edit** a written section by clicking its text, or with **Edit** in its header. The summary is the first section. It is no longer edited in Case details.
- **Add** a section with **+ Add section** at the end of the report, or **+** in a section's header to add one below it. Start from a blank section or a template: Scope, Timeline narrative, Root cause, Containment, Eradication & recovery, Impact, Recommendations, Lessons learned. A template gives the section its title and a prompt for what to write.
- **Reorder** sections by dragging the handle in a section's header, or with **↑** and **↓**. Generated sections can be moved too.
- **Hide** a section you don't want readers to see. Hidden sections are listed at the bottom of the report, where you can show them again. They are left out of the PDF and the Markdown download.
- **Delete** a written section with **Delete**. History keeps it, so you can revert the deletion.

Unsaved text is kept in your browser tab until you save or discard it, so a reload doesn't lose it. If someone else saves the same section while you are editing it, you are told before your save replaces their version.

## Writing

Sections are written in Markdown: headings, **bold**, _italics_, lists, checklists, quotes, code, tables and links. The toolbar inserts the common ones, and **Preview** shows the result. Keyboard shortcuts:

| Keys           | Does                |
| -------------- | ------------------- |
| Ctrl/⌘+Enter   | Save                |
| Esc            | Cancel              |
| Ctrl/⌘+B, I, K | Bold, italics, link |
| `[[`           | Link a case item    |

Raw HTML is shown as text, and links only work for `http`, `https` and `mailto` addresses.

## Linking to hosts, events and indicators

Type `[[`, or press **Item** in the toolbar, and search for a host, event or indicator. The link is written as ordinary Markdown with a `midden:` address, for example `[DC-CORP-01](midden:host/h_dc)`. If you selected text first, that text becomes the link's label.

On the Report tab, a link opens the host or event, or the Indicators view filtered to the indicator. If the item has since been deleted, the label stays as plain text.

In the Markdown download, links become text that reads well anywhere: hosts in bold, events with their UTC time, and indicators as code.

## Images

On a server, press **Image** in the toolbar to pick an image already in the case or upload a new one. You can also paste a screenshot or drop files into the text. Each upload is an evidence file attached to that section, with the same hashes, custody record, size limit and checks as evidence on events and hosts.

Only recognised image formats (PNG, JPEG, GIF, WebP) are shown in the report. A file flagged as dangerous, or one that isn't an image, is linked instead of shown, and opens its evidence record when clicked.

The Markdown download can't carry the images, so each one becomes a note naming the file and the start of its SHA-256 hash, for example `*[Image: beacon.png, sha256 1a2b3c4d5e6f…]*`. The PDF includes the images.

The standalone `.html` file has no evidence files, so it can't add images, and shows a placeholder for any already in a case file.

## Agent drafts

An AI agent connected over [MCP](mcp.md), or a script using an API token, can write the summary and report sections. Anything written with a token is an **agent draft** until a person accepts it:

- The section shows an **Agent draft** badge with the agent's name and the time, and a magenta bar down its side. Hover over the badge to see whose token it used.
- The toolbar shows how many drafts are waiting, such as **2 agent drafts to review**. Click it to go to each one in turn.
- Read the draft, fix anything that's wrong, then press **Accept**. Editing a draft doesn't accept it: the badge stays until someone presses **Accept**, so a typo fix can't pass as a review.
- Anyone who can edit the report can accept a draft, and History records who did. Viewers see the badge, but not the button.
- If an agent changes a section you already accepted, it becomes a draft again.
- No token can accept a draft, and an agent can't remove the badge any other way.

Drafts that nobody has accepted are still part of the report, so you can see them in context, but every download marks them. Each one opens with "Agent draft by triage-bot, not yet reviewed." in the PDF and the Markdown file, and the Download PDF dialog says how many there are. Hidden sections aren't downloaded, so their drafts don't count.

To undo an agent's change, revert it in History. That puts back the earlier text and removes its badge together.

## Downloading a PDF

Press **Download PDF** on the Report tab and choose:

- **Style:** **Cyberpunk**, the app's dark neon look from edge to edge, best for reading on screen; or **Print-friendly**, black on white, best for printing. On paper, the tactic and status colours are darkened so they stay readable.
- **Page size:** **Letter** or **A4**. The first time, it follows your browser's language settings.

Both choices are remembered in this browser. **Continue** opens your browser's print dialog: choose **Save as PDF** as the destination and leave **Margins** on **Default**. The suggested file name is the case number and name, for example `IR-2026-0142 Operation Glasshouse report.pdf`.

Every PDF has:

- a cover page with the case name and number, the classification, the lead analyst and when it was made;
- a contents page listing the numbered sections;
- the sections in the report's order, without hidden or empty ones and without the editing controls;
- the classification at the top of every page after the cover, with a TLP label shown in its colour on black;
- the case name and number at the foot of each page, and "Page n of N" in Chrome and Edge;
- a note opening any section that is still an [agent draft](#agent-drafts).

Links to hosts, events and indicators become plain text, since they can't open anything in a PDF. Long tables repeat their header row on each page, and table rows and images aren't split across pages.

### Browsers

The PDF is made by the browser, so it works offline and in the standalone file.

| Browser      | Notes                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Chrome, Edge | Everything above.                                                                                                        |
| Firefox      | No page numbers. If the Cyberpunk background comes out white, turn on **Print backgrounds** in the print dialog.         |
| Safari       | Cyberpunk PDFs can have white borders round each page. If the background comes out white, turn on **Print backgrounds**. |

The browser's own print command (Ctrl/⌘+P) also prints the report while the Report tab is open, always in the Print-friendly style.

## Exporting the whole case

The PDF and the Markdown file are the report only. To keep or hand over everything, export a [case archive](archive.md) from the Cases page: a zip with the report and the full case on one linked page, the evidence, the original scan files, the change history and checksums.

## Agents and the API

The report is part of the case's operation log, like everything else, so every change has an actor and a time, and can be reverted from History. Over MCP, `get_case` returns the section order and the written sections, with their `midden:` links kept so an agent can look the items up, and which text is still a draft. With a write token, `add_report_section` and `update_report_section` write [agent drafts](#agent-drafts). See [Connecting AI agents](mcp.md).
