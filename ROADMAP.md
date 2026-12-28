# Shelf — what's next

Where things stand, and what's left to do. Newest first.

## Next (not released yet)
- **Check Video Quality…** (started, on the branch `quality-check`): heavy compression, square blocks, fizz around
  outlines, a logo or watermark that never leaves the screen (boxed on a moment of the video), an upscaled picture.
  Calibrated on real videos (finds a corner logo and a centred "SAMPLE", none on 8 clean episodes; upscaled 1080p
  SpongeBob flagged), but made-up test pictures still fool it (big crisp cells read as blocks and overlays). To do:
  make those checks hold up on any picture, then the window test.
- **Accuracy on shows nobody tuned for**: Phineas and Ferb seasons 2–4 are kept aside for this (65 of 67 right, but their
  file names were already good). Don't tune against them. Still to do: a few more shows, with file names that don't help.

## Done (3.1.0)
- **Videos copied off a DVD or Blu-ray.** Their names come from the disc ("title_t00.mkv", "C1_t00.mkv") and say nothing.
  **Read Title Cards** now reads the title on the screen, looks the movie up on TMDB and checks its length. When it isn't
  sure, it asks. About 10 seconds per video.
- **Reels of trailers are set aside.** A disc's trailers go in the movie's Trailers folder, where Plex lists them as its
  extras. If Shelf got it wrong, click "It's Not Trailers" in the file's details.
- Names like "title t00" are no longer looked up on TMDB as if they were films.

## Done (3.0.0)
- **A new look.** Your shows are posters on a shelf, and the window takes on their colours. Questions open right under the
  file they're about, and a Needs You view gathers them. The Living Room look is restyled to match. Nothing was removed.
- **Reading title cards has its own screen**: each card is shown as it's found.
- **Read Title Cards is much faster**: a new reader runs on your graphics card (or the processor without one). On the 13
  test sets it takes 17 minutes instead of 60: about 6 times as fast from an SSD, 1.3 to 7 times from a hard disk. Shows
  without title cards gain least, because Shelf has to listen to them.
  If the graphics card is too slow, short of memory or stops answering, the processor takes over by itself.
- **Asks when a season's file names can't be trusted**: if the cards show that some files in a season are misnamed, Shelf
  asks about the ones it knows only by their name.

## Done (2.18.0)
- **Check Video Health…** (Tools menu): finds videos that are cut off, scrambled, half empty, or can't be played, on your
  Plex server (everything already there, over SSH, reading only a few moments of each) or in a folder on this PC.
  "Every Second" plays them completely. Damaged ones on the server can be set aside.
- **Videos are checked before they go to your Plex server** (Send to Plex and Server Files). A broken one is held back
  and Shelf says why; you can still send it.
- **A crash or power cut can't leave a broken video that looks finished.** Copies get their real name only after they're
  read back and compared. If Shelf stops halfway through a rename, the next start picks up what was done, so Undo works.
- **Shelf checks there's room** before renaming to another drive, copying, splitting, converting or downloading.
- **A new Tools menu** holds the tools for your videos and your server; ⚙ keeps settings, help and updates.
- **Easier to read**: darker small text in both looks, light and dark; nothing under 11 px; small links are easier to hit.
  A file that needs you keeps its name in the list, with the reason under it.
- **Fixed**: on a slow PC, or with the window covered, Fix My Plex Library could add nothing when you clicked Add Files,
  and keys like F2 in Server Files could do nothing right after making a folder.
- **For whoever works on Shelf**: the biggest files are split up (app.js, main.js, scan.js, parser.js). GitHub tests every
  pull request (Windows, real windows, a real SSH server), with a linter and a type checker. Skipped tests say so, and
  problems Shelf works around are noted in startup.log (never file names).

## Done (2.17.0)
- **Read Title Cards is right more often, and about a fifth quicker.** On 181 test videos (SpongeBob, Dora,
  MythBusters, Over the Garden Wall) it names all 181 right, up from 179, and needs to ask you about 10, down from 17.
  None is named wrong without asking. It took 37 minutes, down from 46.
  - Cards it used to miss are read: lettering that bounces or tilts, is bent round a circle, or is nearly as dark as
    the picture behind it (red on dark green, yellow on blue); cards after a long opening; very short titles ("13", "Ugh").
  - One word on screen no longer counts as two words of a title ("Gary" passing for "Wary Gary").
- **Uses what's already in the file first**: chapter marks say where an episode starts, and when a card can't be read,
  the file's own subtitles say what's spoken, in a moment, before Shelf listens to the sound.
- **Listening is quicker**: the same speech model, stored in a form that's faster to run. Shows Shelf knows by
  listening take about 8% less time (Dora, MythBusters), with the same answers. The download is about 20 MB bigger.
- **A long special cut into two files is put back together.** Only one half of "Truth or Square" has the title card;
  Shelf now spots the other half next to it, asks you once ("Yes, It Is"), and names them "- pt1" and "- pt2", which
  Plex plays as one episode. The two halves are no longer listed as duplicates of each other.
- **Splits land in better places**: a cut goes to a black, silent moment first, then black, then a long silence. A
  cartoon known only by its dialogue isn't cut where its words were heard: Shelf looks for where it really starts.
- **Says so when it finds nothing**: a video with no readable card and no dialogue it knows is marked "No card found",
  instead of looking like the others, and the count is given at the end.

## Done (2.16.0)
- **Make videos smaller while you rename them**: Rename Now has a new switch, "Make N videos smaller" (off until you
  turn it on), with your choice of quality (Looks the same, Very close, Smallest), format (HEVC, H.264, or AV1 on
  cards that can make it), size (as it is, or 2160p down to 360p; never bigger) and file type (MKV or MP4). Each video
  is measured first, made on your graphics card, checked, and kept only if it came out smaller; if not, it's renamed
  as it is. A loud start is turned down and sound tracks changed first. Copy keeps your originals; Move sends them to
  the Recycle Bin; Undo removes the new copies. The button shows how far along it is ("Making 2 of 5 smaller: 40%…").
- **Fixed**: switching between Move and Copy in Rename Now now updates what it says will happen to your originals.

## Done (2.15.5)
- **Convert Videos quality preview is ~10× faster** (about 12 s on a 24-minute 1080p video instead of 2 minutes; 6–8 s on 576p/720p), while picking the same quality settings and keeping the side-by-side comparison picture.
  - Probes three settings spanning the useful range in one parallel pass on the graphics card and fits a smooth monotone curve (adding a bracket probe automatically when a video falls outside the span), joining the five samples into one frame-locked stream per probe so the card and quality scorer start up once instead of five times.
  - Uses faster 100% lossless sample formats (`utvideo` for 8-bit video, `ffvhuff` for 10-bit/HDR), runs the packet scan in the background, and times the card while the processor finishes scoring.
- **Convert Videos converts nearly twice as fast on NVIDIA cards, at the same or smaller file size for the same quality.** Tuned NVENC settings (`p5` with quarter-res multipass and balanced adaptive quantization) run ~1.8× faster on 1080p (15× real-time on an RTX 3070, up from 8.6×) while keeping the processor free and matching or beating the previous file size at the same VMAF score.
- **Faster batch conversions:** when converting a list of videos at one chosen quality, Shelf only looks for that quality level and skips re-timing each file.

## Done (2.15.0)
- **Read Title Cards is twice as fast as 2.14.0, and right more often.** On 181 test videos (SpongeBob, Dora,
  MythBusters, Over the Garden Wall) it took about 46 minutes, down from 94, and named 179 right, up from 173. None
  is named wrong without asking: the other two (a 6-episode compilation, and half of a long special) are asked about.
  - Each reading is quicker (the text reader no longer reads black-and-white pictures a second time inverted), and
    judging what was read against the show's titles is 12 times faster, so the text readers are kept busy.
  - Noise that only loosely looks like a title no longer stops the search for the real card; a long compilation whose
    two cards were read is asked about, not named as those two; a special as long as the video beats a few weak
    cards; Dora's names are kept when what was heard only loosely disagrees.
- **Faster file transfers** (Server Files, Send to Plex): big files go over several connections at once, and a
  faster way of sending is used when the server allows it. Every copy is still checked against the server's own
  SHA-256 before it gets its real name, and every connection checks your server's fingerprint.
- **Reading title cards from your Plex server fetches only what it needs again** (2.14.0 fetched most of the video).
- **Safer**: Electron 44.12.2 (a security fix); FFmpeg may only open the files and server addresses Shelf gives it;
  Server Files won't delete a folder above your Plex libraries or home folder; file names from the server can't
  point outside the folder you chose; Windows' reserved names (CON, NUL…) are handled in every form.
- **Fixes**: Undo puts a song's name back even when restoring its tags fails; titles like Spider-Man and X-Men keep
  their hyphen; Server Files no longer retries forever when your home folder can't be read; a failed Plex order
  change no longer says it worked; a TMDB key test isn't answered from a remembered result.

## Done (2.14.0)
- **Read Title Cards is more than twice as fast**: 310 test videos took 2 h 16 min, down from 5 h 9 min (56% less
  time). The text readers no longer sit idle: a likely frame's other looks (its lettering as one block, the frame at full size, the end of the still moment) are read alongside the
  first, the next frame is taken from the video (and read) while this one is, the deep look's five sizes are read at
  once, and a video's loud start is measured while it's scanned. Up to 10 text readers on a big processor (was 6).
  Listening is quicker too (no slow retries on unclear speech). A special as long as the video, named in its file,
  only has its start looked at (one card, there), not searched end to end for cartoons that aren't in it.
- **Closer to right, and never confidently wrong.** Over 310 test videos (SpongeBob, Phineas and Ferb, Dora,
  MythBusters, Over the Garden Wall) 302 are now named right, up from 296, and none confidently wrong: the other 8 are asked about.
  - A door sign or other text naming a character ("SQUIDWARD'S") no longer passes for a title whose telling word
    wasn't read ("Squidward in Clarinetland"); a jumble after a fade ("1% rE wr Pgs") no longer passes for a short
    title near the file's number ("New Digs"), so the search for the real card goes on (Fungus Among Us).
  - Half of a long special ("Truth or Square" in two files) is that special, not the cartoons heard in it.
  - The scan looks everywhere this show's first card has been, plus the usual spot, with looks either side (cards
    that zoom in have no still moment).
  - One card read in a video twice that episode's length is asked about, never one sure episode; cartoons that fill
    only part of a long video aren't treated as settled; the guess for an unread second cartoon skips episodes other
    videos in the folder hold.
  - Listening skips the show's opening (the theme song) and favours the season the file's name gives, beside the
    seasons the folder's other videos were heard in: rough hearings of another season no longer drown out a title
    heard clearly (S06E20 "Toy Store of Doom"), and a plane story from season 13 no longer drowns out season 1's
    (MythBusters).
- **Split two-episode files too** (Settings → TV, off by default): neighbouring episodes in one file get a file
  each, when every card was read clearly.

## Done (2.13.0)
- **Fix Episodes Cut Too Early…** (⚙ menu): episodes Shelf split before this version could have the end of one playing
  at the start of the next. It checks every episode Shelf split (from its history: where each later one's title card
  really starts), lists the ones off and by how much, and puts them right: the seconds before the card go back to the
  end of the episode before, losslessly (no re-encoding). The old files go to the Recycle Bin. On your Plex server both
  new files are sent and checked first, then the old ones are set aside ("….shelf-original": Plex ignores them, Free
  Up Space deletes them) and the new ones put in their place; a failed send changes nothing there. Plex rescans.
  Of the 65 SpongeBob episodes split here, 7 were off (5 to 43 s).
- **Exact cuts.** Cuts now go where they're asked even when a video's timestamps don't start at zero (a cut 0.02 s
  before a keyframe went to the next one, 2.5 s on), using the keyframes the file itself marks; every piece's picture
  is checked for length, and made again exactly if a copy came out off.
- **Splitting cuts at the title card, never seconds off.** Shelf cut at the black or silent moment nearest before the
  second cartoon's card, however far back: where a show cuts straight to the card, that was a pause in the dialogue
  (To Love a Patty lost its last 27 s to Breath of Fresh Squidward). Of 37 cuts in SpongeBob seasons 5 and 6, 18 were
  18-49 s early. Now the cut is the card's first frame (the last new picture, black or fade before it), and every one of
  the 37 lands there. Where the video has no keyframe at that frame, the two pieces are made again from exactly there
  (the graphics card, high quality; sound and subtitles copied); otherwise it's lossless as before.
- **Convert Videos: .mp4 into .mkv works.** An .mp4's own text subtitles (mov_text) can't be copied into .mkv, and
  ffmpeg stopped with "Error while filtering: Function not implemented" on every .mp4 with subtitles. They become SRT.
- **Specials a release names as season 0** (SpongeBob's "S00E01 - Christmas Who", which TMDB lists as S02E09), checked
  on 8 real specials: 8 of 8 right (was 1), none asked.
  - Their cards are judged with the season their title is in, not season 0's (a good reading of a season 2 card was
    held to the near-perfect bar for other seasons).
  - A card after a long opening (Party Pooper Pants at 2:56, The Sponge Who Could Fly at 7:46) is the first cartoon's.
  - The card and the title naming the same episode: listed once, and not asked about.
  - A short title read exactly ("Ugh") is enough to find an episode in another season.
  - A special whose card can't be read keeps its title against rough readings of other episodes.
  - A one-word title one letter off, once, in a jumble ("pater") is no longer that title ("The Paper").

## Done (2.12.0)
- **Convert Videos…** (⚙ menu): smaller, or into H.264 / HEVC / AV1, .mkv / .mp4, or a smaller picture, made on the
  graphics card (NVIDIA NVENC: the card reads, resizes and makes the video; the processor stays free). Shelf tries
  five short moments first and shows three choices (Looks the same / Very close / Smallest), each with its size, how
  much smaller or bigger, a quality score (VMAF against the original) in plain words, and a moment next to the
  original to drag between and zoom. Sizes are estimated from how much the original spends on the same moments
  (within 2% of the real thing). Won't keep a copy that came out bigger. Next to the original, in a folder, or in place
  of the original (to the Recycle Bin once checked). Interlaced video deinterlaced; covers, subtitles, chapters and
  every sound track kept. "What do these mean?" explains H.264 / HEVC / AV1 and .mkv / .mp4 / .avi.
- Still to do for converting: in Rename Now (convert while renaming) and for videos on your Plex server (copied
  here and back); AMD and Intel graphics cards (their own encoders; today they use the processor); HDR to SDR for
  H.264; making the sound smaller too (it's copied as it is).
- **Read Title Cards, checked against a whole season** (SpongeBob season 5 as one release numbers it, 20 files, in TMDB's
  order, every file's real episodes known):
  - Signs and logos are no longer title cards: the Krusty Krab's sign was "The Krusty Plate" in three files, a channel
    logo "Night Light", Patchy the Pirate's opening "Pat No Pay". A rough reading now has to show the word that tells
    the title apart from the show's other titles, and a title of short words has to be read on its own.
  - Half-hours of three cartoons: the third card is looked for where the second cartoon should end (by the list's
    lengths). Before, a third episode found by its air date had its marker guessed at 11:46, on top of the second.
  - Cards that aren't still moments (The Donut of Shame, lightning behind it): read around where they should be.
  - Specials: one as long as the video, from the next season, is taken from its card (Pest of the West, What Ever
    Happened to SpongeBob?); with no card read, the only one as long as the video is suggested (Atlantis SquarePantis).
  - A season whose names are numbered another way (most cards name other episodes): name-only guesses are asked.
  - Where a show's first card usually is: the commonest place, not the middle of the last five (two specials had
    moved SpongeBob's from 45 s to 56 s, so the first look at New Digs found nothing and it took 19).
  - Loud starts are turned down in split episodes too (88 of 100 SpongeBob episodes had kept the loud logo).
  - Inspect: a changed or removed episode takes its title-card marker with it.
- Still to do for title cards: cards in lettering the reader can't make out (Goo Goo Gas' slime, Atlantis
  SquarePantis' stone); a 42-minute special is still searched as four cartoons when its card isn't read.

## Done (2.11.0)
- **Sound tracks.** A video's details list its sound tracks (English, Hindi…). Shelf plays your language first
  (Settings → File Names → Sound tracks: play it first, keep only it, or leave them), or untick tracks to remove them.
  Rename Now makes a new copy with nothing re-encoded; Undo removes it. **Add a Language from Another File…** takes
  the sound from another copy of the episode, lined up automatically, and refuses one that can't stay in time (a
  different cut, or a European copy running 4% fast). Not for videos on your Plex server yet (each would have to be
  copied here and back).
- **Covers kept in copies.** A Matroska video's cover picture came out of a loud-start copy as a second video track;
  it stays a cover now.

## Done (2.10.0)
- **Missing Episodes: do you have every one?** A show's heading in the list (and the ⚙ menu) can show which of its
  episodes you don't have yet, season by season, or "You have all 77 episodes". It counts the show's files in the
  list and the ones in its folder on your Plex server (names only, nothing changed there), compared with the show's
  full episode list in the order Plex uses. A file holding several episodes counts for each, your picks in Inspect
  and splits count, specials are kept apart, and episodes that haven't aired yet aren't missing. Episodes numbered
  in another order and files that don't say which episode they are are pointed out. Copy the List copies the gaps.
- **Ctrl+Z undoes more.** In the list: picking a show or episodes, Check All's "It's Right" and cut moves,
  splitting, searching, and files taken off the list, newest first, then Rename Now as before (no more half-minute
  limit for a removed file). In Inspect: Ctrl+Z / Ctrl+Y (and Undo / Redo buttons) for every change to the
  episodes, cuts and marks, and the whole visit is one step in the list afterwards. In Server Files: renames and
  new folders (a folder is only removed while it's empty).
- **Server Files: pick several files and folders** by dragging a box, with Ctrl and Shift as in Windows.
- **Deleting on the server shows it's happening.** In Server Files the question closes at once and the server side
  says "Deleting “Season 2”… 12 of 40", with those rows greyed out, while you carry on (it used to sit with a greyed-out
  button and look frozen). Files are deleted a few at a time, so it's quicker too (Free Up Space as well).
- **Quieted logos stay in time with the picture** in .mkv files (the sound was 21 ms behind).
- **Inspect's title-card markers are where the cards are.** A rough reading of another episode (the Nickelodeon logo
  "read" as Plankton!) no longer shows up as a card; a card whose lettering can't be read (Bubblestand, Suds) is shown
  about where it is, from where this show's other files have theirs, marked as an estimate (≈), and Inspect opens there.

## Done (2.9.0)
- **Updating Shelf keeps it pinned to the taskbar.** Installing a new version over the old one used to remove
  Shelf's shortcuts and make new ones, which unpinned it. Now the shortcuts (and the pin) stay; a fresh set is made
  only if you install to a different folder.
- **Loud logos turned down.** A short burst at the very start that's much louder than the show (the Nickelodeon
  logo before SpongeBob: about 10 dB louder) is found while reading title cards, and Rename Now brings it down to
  the show's level. Only the sound of those few seconds changes; the picture and everything else are copied as they
  are. The side panel says what it found, and Rename Now has a switch for it. Like making songs smaller, Move sends
  the original to the Recycle Bin and Undo removes the new copy.
- **Drag to reorder episodes in Inspect** (or Alt+↑ / Alt+↓ on the grip): the order they play in, which the name
  follows ("Ripped Pants & Bubblestand"). In split view it changes which part is which episode.
- **A clearer question when Shelf isn't sure.** "Which episodes are in this file?", one short reason
  ("Title card: “Ripped Pants”, but the file's name points to S01E08–E09"), and answers that are just the episodes,
  each with a small tag for why it's offered. Shelf's own pick is the first answer.
- **Names that count cartoons are read that way.** "S01E04E05 Bubblestand - Ripped Pants" in a half-hour video was
  taken as "the 4th half-hour" (E08–E09); a run of numbers, or a title matching its number, now settles it. Also
  read: runs of three ("S01E01-E02-E03") and a one-word title next to the one it aired with ("Sleepy Time - Suds").
- **Listening can't overrule the name and a title card.** The theme song "sounding like" another episode split a
  correctly named file in two; a hearing that disagrees with both is now ignored, and only episodes the file holds
  show up in Inspect.
- **A rough reading can't overrule a name whose titles fit its numbers.** On a whole season of SpongeBob (20 files),
  the bubbly "Suds" card read as "Scaredy Pants" and garbled credits read as season 11's "The String" split two
  correctly named files; now a contrary reading only counts when it's clear (or a card you marked). Season 1: 20 of 20
  right, with nothing to ask.
- **Title cards known by listening are placed where the card is**, where Shelf looked for it (Suds at 12:05), not
  where the word was said (14:22), and Inspect labels them "heard".

- **Fixes from a code review:**
  - Opening a server video in Inspect that can't be read no longer locks up later server actions until Shelf
    restarts.
  - MusicBrainz and AcoustID lookups give up after 30 seconds instead of waiting forever, so one stuck request no
    longer holds up every music lookup after it.
  - Quitting stops the speech reader and picture jobs.
  - Songs made smaller get the album's cover.jpg too.
  - Undoing a split on your server gives the original its name back before removing the pieces, and its undo record
    is written safely.
  - Server Files no longer redraws the whole folder on every click or arrow key.
  - The app's own test now checks its results.
## Done (2.8.0)
- **Every episode in Check All has a picture, and never a black one.** Episodes known from their file name or from
  what was heard used to show none; now each shows a moment of the video (where a card was, where the words were
  said, or about a minute in). A frame that's the black of a fade is passed over for one a moment later.
- **Inspect** (it was "Check Episodes") opens on the title card, or about a minute in, instead of the black first
  frame, and its picture strips come about twice as fast (made in four pieces at once) and instantly the second time.
- **Clearer buttons.** Check Episodes… → Inspect…, Fix… → Inspect…, Take Off the
  List → Remove from List, and "Is this the right one?" → "Which show is this?". The other shows fold away behind
  "Not this show?" when Shelf is sure.
- **The side panel in a clearer order:** the episode (with "Holds one / two or more" at its foot), the name it'll be
  saved as, then which show it is with the search for another right under it.
- **Naming episodes in Inspect is easier:** the episode picker starts with Suggested episodes, and the first is what
  Shelf reads on screen right now (scrub to a title card, press M, then Enter). Inspect shows a picture at once while
  the video loads.
- **One episode or two, by the video's length:** one title card read in a video long enough for two cartoons means
  there's a second one (the one that aired with it, or the next), to check; one about as long as the episode is just
  that episode, for sure.
- **Deep Scan by itself.** After Read Title Cards, the videos it couldn't recognise get a closer look straight
  away, without asking again (Settings → TV: Deep scan by itself). Deep Scan says what it does, and looks like a button.
- **Your marks teach Shelf.** A title card you mark in Inspect tells Shelf where that show's cards are, and its
  next scans look there first.
- **Fewer wrong titles, more found:** a video split off a longer one has its card read from its first seconds
  ("Unfair Science Fair Redux": not found before, now in 8 seconds); a title that starts like another ("Unfair Science
  Fair" / "...Redux (Another Story)") gets a second look; a stray smudge no longer passes for a short title ("Flop
  Starz" in "Rollercoaster"); and a title in the file's name stands when listening ranks it a close second.

## Done (2.7.0)
- **Reading title cards is about a fifth quicker, and keeps learning.** Shelf hears the silent gap before each
  cartoon (under a second) and looks just after it first, instead of first going through minutes of video; when that
  finds the card, a video takes 2–5 seconds instead of 8–13. What it learns about each show (when its cards come,
  which words on screen are only credits) is kept between scans, so the next folder of a show starts already knowing
  it. Credits no longer pass for a title ("Story By …" was read as "Imperfect Storm"), a title read from one passing
  frame must be read twice, and a title Shelf turned down can't come back in the list. 34 test videos: 420 s → 331 s,
  with as many or more cards found.
- **Fewer wrong titles.** A one-word title is no longer made of letters from two different words: a half-read
  "Two Faces of Squidward" ("Sou DwArd") was taken for "UpWard". Pressing Stop while Shelf listens to an episode
  keeps the title cards it already read in that video.
- **Shelf's own key for your server is always a good one.** The SSH library spoiled about one new key in 256 (the
  server then turned it away); Shelf now checks each key it makes and makes another if needed.

## Done (2.6.0)
- **Server Files**: copy between your Plex server and this PC, like FileZilla (Menu → Server Files…). Two sides,
  drag or Copy, pause and resume, files already there asked once.
- **A better splitter** (Check Episodes → Split Into Files): each part shows a picture of itself, the likeliest
  episodes are one click away, and Read Title Cards works right inside it (about 7 seconds for a SpongeBob
  half-hour). A cut in the black gap between cartoons now shows the end of one and the start of the next, with the
  gap's length between them, instead of two black frames.
- **Check All, tidier**: smaller cards (eight on a screen), how each was known on its picture, the new name on one
  line, and Read Title Cards for the episodes known only by their file name.
- **Needs You** is a calm card: no coloured strip or outline.
- **Reading title cards is quicker**: the next video is prepared while one is being read, and a show's title card
  is looked for first where it was in its other episodes. Over the Garden Wall: 38 seconds instead of 68.

## Done (2.5.0)
- **A more refined look.** The list is calmer: a match by file name is said quietly, one read from a title card
  shows a tiny picture of the card. The Needs You card is compact. A show's Check All and Split All are matching
  buttons, Add says what it does, and the details pane makes the next step (Split into 2 Files) the dark button.
  Check Episodes now belongs to the light looks too: Shelf's own window around a dark video screen. Rename Now leads
  with choosing your library folder when there isn't one yet. Many small fixes to fit and wording.
- **Shows without title cards are recognised by listening.** For Mythbusters, documentaries and preschool shows,
  Read Title Cards now listens to the first minutes of each episode (whisper.cpp, on this PC; nothing is uploaded)
  and matches what's said with every episode's description. In testing it found that a "Season 1" set of
  Mythbusters is really Season 2 in the official list, which is why Plex showed the wrong episodes. Shows that turn
  out to have no title cards are only listened to after the first couple of files, which is much quicker. A
  one-episode-long show is read in one place, not four. Shelf doesn't listen where the episode list has nothing to
  match words with (TVmaze describes only 1 of SpongeBob's 35 seventh-season cartoons; TMDB describes them).
- **Splits happen by themselves** when every cartoon's title card in a file was read clearly but they aren't next
  to each other in the list (so Plex needs a file each): no more "Split into 2 Files" on each one. Check All shows
  every cut to check.
- **Check All**: every episode of a show on one page, each with its proof: the title card Shelf read, or the
  sentence it heard with the telling words marked, or a plain "known by its file name". Splits show the last frame
  before each cut and the first after, with buttons to move the cut. Say "Right" to each (Enter), "Fix…" to open
  Check Episodes (F), or Mark All Right.
- **Plex showing the wrong episode**: Fix My Plex Library now also lists files whose name says one episode while
  Plex shows another. When the name is right, Plex is using another episode order for the show, and Shelf can set
  the show to the order it names files in (Plex's own Edit → Advanced → Episode ordering), in one click.

## Done (2.4.0)
- **Choose Shelf's icon**: Settings → Look → App icon has nine styles (Automatic, which matches the look, plus Amber,
  Walnut, Sage, Ocean, Sunset, Midnight, Graphite and Paper). The window, the taskbar button and installed Shelf's
  desktop, Start menu and pinned shortcuts all change to match; only shortcuts that open Shelf itself are touched.
- **A tidier Settings window**: pages down the side (Look, File Names, TV Shows, Music, Keys, Speed, Privacy & Data)
  and a search box that finds any setting. Every setting says in a line what it does. File Names shows how your
  files will be named as you flip the switches. All three keys sit together on one page, each saying whether it's
  added, what it's for and where to get one free. A missing key is pointed out where it's needed.

## Done (2.3.1)
- **Adding music is much faster.** Albums tagged by Picard (one edition named, with titles and track numbers) are
  matched from their own tags, with nothing to look up: a 1,466-song library is ready in about 8 seconds instead
  of over an hour. MusicBrainz is asked only about the rest, and an album with songs from several editions now
  takes one or two questions instead of up to fourteen.
- **Covers show in seconds.** They come from the songs themselves (shrunk on a background thread), and for albums
  without one, from the Cover Art Archive straight away (the edition the tags name; eight at a time). A cover that
  arrives no longer makes the whole list draw itself again.
- **The same song twice** (an Ogg made from a FLAC that's still there, say) is spotted: both copies sit on their
  track and ask which to keep, instead of Plex showing the song twice.

## Done (2.3.0)
- **Music**: drop in a music folder; songs are grouped into albums (tags first, then folders; CD1/Disc 2 folders
  join their album; loose songs go with their first official album), each album is looked up on MusicBrainz and
  the best-fitting edition picked (MusicBrainz ids in the tags, else track titles, numbers and lengths; the
  tags' year tells same-named albums apart). Album shelves with covers, "6 of 19 songs", **Other Editions…**,
  **Search…** and **Looks Right**; each song's tags now → after; Rename Now writes tags and covers (in each song
  and/or cover.jpg) and files songs as `Music/Artist/Album (Year)/01 - Title.ext`; lyrics (.lrc) go along; Undo
  puts names, tags and covers back. Settings → Music: covers, year in album folders, genres.
- **Songs recognised by their sound** (AcoustID, with your free key; Chromaprint's fpcalc is built in, fetched
  by the build only if it's byte-for-byte the checked file) when nothing is found by name.
- **Make lossless songs smaller**: in Rename Now (FLAC/WAV/AIFF/ALAC → Ogg Vorbis q6 or Opus 160, tags and cover
  along; Move sends originals to the Recycle Bin once each copy is checked), and **Make Music Smaller…** for the
  songs already on your server (originals set aside as "….shelf-original" until Free Up Space; Undo).
- **Warmer, matching colours**: a new amber app icon (instead of blue) and a matching "Opening Shelf…" picture;
  switches, "Sure" badges and Check Episodes' markers in a warm sage instead of a cool green; shows and albums
  without a picture get warm colours; the download page matches the app.
- **The server windows look like the rest of Shelf**: serif titles, quiet icon tiles, plain-text names, buttons
  that stay in sight however long the list, and windows that never run past the bottom of Shelf's window.
- **Music on your server**: a Music folder in Server Settings (found from Plex's music library), Send to Plex puts
  songs and their album's cover.jpg there, and Plex rescans.

## Done (2.2.3)
- **Check Episodes, redesigned**: the picture takes all the room the controls leave (Save and Cancel moved
  beside the parts), the controls say what they do (1 s · Frame · Play · Frame · 1 s, Show All), and the
  row of keys became a **Shortcuts** card (`?`). Split view has a **cut bar**: the last frame before the cut
  and the first after it side by side, ‹ › to pick a cut, **Nudge** to the clean cutting point before or after
  (`,` `.`), **Preview Cut** (`P`), **Move Cut to Playhead**, **Add Cut** and delete. A part much shorter or
  longer than its share of the video says so. Snappier too: the timeline redraws once per frame, and the
  playhead slides instead of making the window lay itself out again.
- **Fix My Plex Library: pick seasons**, not just shows (open a show to see its seasons), and **Include files
  that already look right** to redo episodes fixed before (they weren't listed any more).
- **Sending to your server is sturdier**: a dropped connection is noticed at once (before, the send could
  hang instead of retrying), a connection that stops moving is given up on after a minute and retried, retries
  go on for about 2 minutes (6 tries), and picking up again backs up past anything that may not have arrived.
- **Free Up Space on Server…** (⚙ menu): finds the files Shelf set aside on your server (originals of videos split
  there, duplicate episodes), shows each with its size and the total, and deletes the ones you pick once you
  confirm. Undo forgets those changes, as they can't be put back any more.

## Done (2.2.2)
- **Split files on your Plex server**: a file whose episodes aren't next to each other (or any file holding more
  than one) can be split right there. Rename reads it over SSH once, cuts it on this PC without re-encoding, sends
  each piece to its season folder and checks it; the original is kept on the server as "….shelf-original", which
  Plex ignores, and Undo puts it back. Split by Hand and Split All work on server files too. (Subtitles of a video
  split on the server are left as they are.)
- **Find Duplicate Episodes…** (⚙ menu): finds episodes that are in more than one file on your server (a half-hour
  as one file and as separate files, maybe in another folder, or a file copied twice) and keeps one copy of each:
  two-part files or one file per episode, your choice, or file by file. The rest are set aside (renamed to
  "….shelf-duplicate", never deleted, their subtitles with them), Plex rescans, and Undo puts them back.
- **The Needs-you card asks less**: a file whose title cards say which episodes it holds offers just what fits
  (Split into 2 Files), not a row of guesses; "Check Episodes…" appears once; and the card moves beside a file's
  details instead of under them.

## Done (2.2.1)
- **Fix My Plex Library: pick which shows to fix.** When the check finds files in more than one show, a window lists
  each show (and your movies) with how many files need a look and why; untick the ones to leave alone.
- **Check Episodes for files on your Plex server**: the video plays, scrubs and shows its timeline pictures straight
  from the server over SSH (only the parts you watch; nothing is saved). Mark title cards and pick episodes as usual;
  splitting stays for files on this PC.
- **Split files whenever you like**: a file holding two or more episodes offers **Split into N Files** (Shelf finds the
  black, silent gap between them) and **Split by Hand…** (Check Episodes, ready for you to place the cuts). A show's
  heading has **Split All**, which splits every such file of the show after one question. Nothing is cut until
  Rename Now, and **Don't Split** undoes it.
- **Title cards are read top to bottom**, in the order the list shows them, and the list follows the file being read
  (unless you're scrolling it yourself). The reading card sits in the corner with room under the list, and beside a
  file's details when they're open, so it never covers anything.
- **Fixed: "Title cards" sat on top of the episode number** in rows read from title cards.
- **Polish**: Check Episodes, the reading card, the episode picker and the details' cards use the same warm colours
  as the rest of Shelf (no leftover blue); a shorter status in the top bar while reading ("Reading 3 of 19…"); a
  file scrolled to by the keyboard never hides under its show's heading.

## Done (2.2.0)
- **A calmer, clearer window.** One top bar (Find, All / Needs you, Read Title Cards, your Plex server, and a ⚙ menu
  for Settings, updates, privacy and about); your shows down the left; one line per file saying the episode, what
  it becomes, and how Shelf knows; and the rename button with where files go along the bottom. Warm paper and ink
  by day, deep brown by evening.
- **Needs you**: the files Shelf isn't sure about are asked one at a time, above the list, as a plain question with
  its answers as buttons (or keys 1–9; N for the next one, E to check the episodes in the video).
- **Details slide in** when you click a file (Enter from the keyboard, Esc to close), instead of a panel that is
  always open. Find (Ctrl+F) narrows the list by file name, show, episode title or code.
- Small, quick animations that only ever move what changed, and none at all when Windows is set to show fewer.
- **Fixed: renames that only change capital letters** (`the matrix (1999).mkv` → `The Matrix (1999).mkv`) were
  refused on Windows as "a file with this name already exists". Undo changes them back too.
- **Editions and split movies**: `Blade Runner (1982) {edition-Final Cut}`, `Kill Bill - Vol. 1 (2003) - cd1`. Before,
  two versions of a film (or its two halves) got the same name and the second was silently skipped.
- **Two files that would get the same name** are now marked "Same name" and wait for you, instead of one being
  skipped at Rename Now.
- **Subtitle languages**: about 80 languages and regional tags (`pt-BR`, `zh-Hans`, `es-419`, `chs`); before, many
  were lost and showed up as the episode title.
- **Anime and other shows numbered from episode 1** (`[Group] One Piece - 1085 (1080p)`, `Show - 05 [1080p]`).
- **IMDb ids** in names (`{imdb-tt0133093}`) are looked up directly.
- **Undo history**: Undo puts back your last 50 renames, one at a time, not just the last one. Taking a file off
  the list can be undone too (Ctrl+Z).
- **Safer moves**: moving to another drive keeps the file's dates; nothing is written through a link that leads out
  of your library folder.
- **Faster and lighter with big folders** (2,080 files, measured in the window): matching 42 s → 27 s, layout work
  15.8 s → 1.5 s, script time 7.2 s → 2.4 s, window memory 11.6 MB → 5.8 MB, poster downloads 5.4 MB → 1.9 MB.
  Rows out of sight aren't drawn, posters are the size they're shown at, lookups kept in memory are capped, and
  title-card reading starts fewer readers when memory is short.
- **Double-length episodes**: once a title card names an episode as long as the whole video (a special like
  *SpongeBob's Last Stand* or *Pest of the West*), Shelf stops looking for a second cartoon. Before, it searched
  the rest of the video for one, which was slow and could turn up a false second episode. On the two real specials:
  114 s → 28 s, and both now come out as one episode.
- **Fixing a file in one click**: when Shelf isn't sure, the Needs you card offers the likeliest answers from the
  show's own episode list (the half-hour the file's number points at, the whole half-hour, a nearby double-length
  episode, just the first cartoon, the half-hours either side). Click one or press its number, and Shelf moves on to
  the next file that needs you, so a whole season can be settled from the keyboard.
- **Fix My Plex Library, faster and clearer**: folders on the server are read eight at a time, Plex is asked
  1,000 files a page with pages side by side, and the title bar says exactly what's happening ("Asking Plex what
  it matched: 3,000 of 12,400…", "Looking through your folders: 412 folders, 5,230 files…") with a Stop that
  keeps what was found so far.
- **Checked on 10 real SpongeBob episodes** (Shelf's own scanner end to end: frame picking, ffmpeg, OCR, matching):
  13 of 18 title cards read by the normal scan, none wrong, same as before the changes.
- **Motion**: sheets rise in and settle, new files slide into place, a changed status springs, a renamed file gets a
  sweep, posters fade in, the details slide in. Only opacity and transform move, nothing loops, and all of it
  is off when Windows is set to show fewer animations.
- **Security**: Electron's fuses are set on the shipped app (it can't be used to run other scripts, and its files are
  checked at start-up); the Windows build pins every action to an exact commit, uses read-only access except for the
  final release step, and runs on Node 22.
- Erase All Shelf Data also removes the startup log and the undo history; a window that keeps crashing shows an
  error instead of reloading forever; the Privacy sheet and README say exactly what's kept.
- **Title cards read far better**: before reading, Shelf now cleans the picture down to the lettering alone. It splits
  the frame into its main colours, keeps the big letter-shaped blobs that sit in rows (dropping the background's
  pattern, bubbles and texture), keeps small letters and dots among them, and turns slanted lettering level (*Life of
  Crime*). Measured with Shelf's own scanner on 44 real SpongeBob videos (61 cartoons whose answers were checked by
  eye): Season 2, with the file names' hints, **32 → 36 of 36** read right in 346 s → 247 s; Season 7, with names
  that say nothing, **25 → 37 of 52** read right, **4 → 0 wrong**, 631 s → 520 s.
- **Fixed: a file where only the second cartoon's card was read** was marked Ready as that one episode, so renaming it
  would have left the first cartoon out of Plex. It's marked for a look now.
- **Live-action shows**: on-screen text isn't a title card, so a "card" that points to another season than the file's
  name says is a question now, not an answer (checked on 16 Mythbusters episodes: "THE SAN FRANCISCO" in a 2003
  episode was being read as 2016's *San Francisco Drift*).
- **When the second cartoon starts late** (a Patchy the Pirate segment, a long first cartoon: *Gary Takes a Bath* 17
  minutes into a 24-minute video), Shelf looks further on, at the moments straight after a fade to black.
- **Fewer false readings**: the show's own logo ("SpongeBob SquarePants") is no longer taken for the episode
  *SpongeBob SpareParts*; when two titles share most of their words (*The Battle* / *The Curse of Bikini Bottom*) the
  word that tells them apart must be read cleanly; a one-word title isn't found by running two words together
  ("porters old" isn't *Sold!*); and *Legends of Bikini Bottom: The Main Drain* is found from "THE MAIN DRAIN" alone.
- **Two episodes written with "&"** (`2x23 & 2x24 - Prehibernation Week & Life of Crime`, `S02E23 & S02E24`) are read
  as both episodes. Before, only the first was kept, and "Prehibernation" didn't match "Pre-Hibernation".
- **Names that only give the season** (`SpongeBob.SquarePants.S07 (3).mkv`, the copies Windows makes of one name) are
  TV episodes now, not movies: Read Title Cards finds which episodes they hold. Without a title card Shelf asks instead of
  guessing "episode 1".
- **A video much longer than the episode it's named after** (a 24-minute file called *Whale Watching*, a 15-minute
  cartoon) is marked for a look once its length is known, unless a title card backs the name.
- **Double-length episodes, carefully**: the early stop only trusts an episode that's clearly longer than the show's
  usual one and no longer than the video itself (TVmaze lists 11-minute *Squid's Day Off* at 30 minutes).
- **Safer moves**: a folder in the library that links outside it is refused before any folder is made.
- **Windows build**: a failing safety test now stops the build (before, only the last test in the list counted);
  the test copy builds again; and a version that's already released is never published again over its installers.

## Done (2.1.0)
- **Read title cards in videos on your Plex server**: after Check Library, Read Title Cards, Auto
  Mode and Deep Scan work on files on the server too. Only the minutes Shelf needs are read, over
  your SSH connection, straight into memory: nothing is downloaded to disk or installed on the
  server. (A SpongeBob half-hour: both cards read in under 10 s, about half the file read.)
- **Lookups are remembered on this PC**: checking the same shows again is near-instant (2,000 files:
  55 s → 2.2 s the second time, no requests). Shows and movies with {tmdb-…} or {tvdb-…} in their
  folder name are looked up directly. Privacy → Forget Remembered Lookups clears them.
- **Adding folders is faster** (2,090 files: 560 ms → 145 ms), and the text readers stay ready for a
  minute after reading title cards, so the next batch starts sooner.
- **Fix My Plex Library**: tidy the files already on your Plex server, from this PC, with nothing
  installed on the server. Shelf lists your Plex libraries' folders over SSH, asks Plex (through the
  same SSH connection) which files it couldn't match or never added, and puts those, plus any not
  named the Plex way, in the list. Rename fixes them *on the server* (an instant rename, nothing is
  copied), removes folders left empty, and asks Plex to rescan. Undo puts everything back. In the
  sidebar under Plex Server, and in the server window.
- **Server folders**: drives linked into /mnt or /media show up (linked folders were hidden); type a
  path or jump to /, /mnt, /media, Home or a Plex folder; a folder Shelf can't open or save in says
  why, with the command that fixes it on the server.
- **Fixed: talking to Plex over SSH never worked** (Connect Plex, finding your Plex folders, "Tell
  Plex about new files"): the request went to this PC's own port 32400 instead of through the tunnel.
- **Title cards read about 40% faster** (8 SpongeBob half-hours: 66 s → 39 s, same 16 of 16 cards):
  several text readers work side by side (one per spare processor core, up to 6), and every part of a
  video gets its thumbnails made at once. Deep Scan, which reads far more pictures, gains the most:
  each moment it checks (41 pictures, two ways) is read 3.6× faster (17.1 s → 4.8 s), same text.
- **Graphics card (Settings → Reading title cards)**: Auto uses it only for heavy video (HEVC/x265,
  AV1, 4K), where it measured 1.5–2× faster; ordinary H.264 TV rips are faster on the processor
  (measured on an RTX 3070 + Ryzen 5 3600). NVIDIA (CUDA) first, then any card (Direct3D 11); if the
  card fails, the processor takes over.
- Tests: `tests/plexfix.test.js`, `tests/hwaccel.test.js`, and `tests/plexfix.smoke.js` (the whole
  Fix My Plex Library flow in the real window, against a pretend server; runs on Windows).

## Done (2.0.0)
- **Send to Plex**: Shelf copies renamed files to your Plex server over SSH, like FileZilla, but
  built in. Set up from FileZilla's saved servers in one click; the server's fingerprint is checked
  every time; Shelf uses its own key and forgets your password; Plex's Movies / TV Shows folders are
  found for you when Shelf can see Plex.
- **Automatic**: Send after renaming, tell Plex about new files, double-check every file (SHA-256,
  done while the next file sends), free up space on this PC, retry dropped connections, resume.
- **Tidier toolbar**: Clear moved to the bottom bar as **Clear List**; on a narrower window the longer
  buttons drop their extra words instead of covering the title.

## Done (1.11.0)
- **Much faster**: matching title cards to episode names (the slowest thing Shelf did) is now about
  20 times quicker and remembers its answers, so marking or removing a title card, opening and
  closing Check Episodes no longer freeze (from up to 10 seconds to a fraction of a second).
  Check Episodes fetches each picture once, stops its picture jobs the moment it closes, and no
  longer blurs over the playing video.
- **Shelf shows when it's working**: what it's doing appears under the title with a moving line,
  for opening a video, updating names, finding where to split, reading title cards and looking up.
- **Fewer, clearer buttons**: **Auto Mode** (top toolbar) reads every TV video's title cards;
  **Deep Scan** and **Check Episodes…** are always in the side panel. Gone: Check Lengths (Auto Mode
  reads the lengths too), the extra Read Title Cards buttons, Next to Check (press N), the Resolve
  window (its answers are now right on the problem card).
- **You decide**: a **One Episode / Two or More** switch for every TV file, with **+ Add Another
  Episode** and ✕ to remove one. "One long episode?" now answers with **One Episode** or **Two
  Episodes**. The cartoon / half-hour question stays on each cartoon show's shelf.
- **Better one-or-two detection**: a file named like `S03E01aE01b` is never taken for one long
  episode; Shelf uses the half-hour the title card it read belongs to.
- **Living Room, calmer**: kept the walnut and the fonts; one palette that goes with the wood
  (cream, burnt orange, harvest gold, avocado). Removed the rainbow mural, the TV set, the CRT
  reader, the stripes and the sunburst.

## Done (1.10.1)
- **Read Title Cards** is now a button in the top toolbar whenever there are TV videos, and on every
  show's shelf (not only shows Shelf thinks are split into cartoons).

## Done (1.10.0)
- **Shelves**: the list is grouped by show (and one shelf for movies), episodes in order, each show on
  its own shelf with its poster and how many files are ready or need a look.
- **Read Title Cards is always there**: on each show's shelf and in the side panel. No setting to turn
  on first. It still asks before it looks inside any video.
- **Questions asked once**: "Is each file one cartoon or a half-hour?" sits on the show's shelf; one
  answer settles every episode.
- **Every file says what's wrong** in plain words, right in the list, and **Next to Check** (or N) takes
  you to the next one. The Rename button says how many files it will rename.
- **Living Room, refined**: real wood grain instead of noise; colours checked for readability
  (every text is at least 4.5:1); chocolate text on the orange; fewer stripes, used on purpose.
- **Windows**: the minimise / maximise / close buttons now blend into whatever is behind them, sit on a
  trim strip in the Living Room, and never cover Check Episodes.
- Buttons are solid in every state (no lighter box inside the Rename button).

## Done (1.9.0)
- **Looks**: choose how Shelf looks in Settings. **Studio** is the clean look you know. **Living Room** is new:
  a 1970s den with walnut paneling, harvest-gold walls, a rainbow arch mural with a TV you drop files
  onto, cream paper windows with poster stripes, and buttons that press in like hi-fi knobs.
  Daytime follows Windows light mode, evening (lamps on) follows dark mode.
- **Life in the room**: the mural rises when the room appears and ripples when you drag files over,
  and the TV switches on to say "Let go to add them". Reading title cards happens on a wood-cabinet
  TV with a channel knob that clicks round. A finished rename sends up a little sunburst. Changing
  the look sweeps the new room in from where you clicked. All of it stays still if Windows is set
  to show fewer animations.
- Fonts (Fraunces, Nunito, Courier Prime) are built into Shelf, so nothing is downloaded.

## Done (1.8.0)
- **Updates button** in the sidebar: checks for a new version only when you click it, shows what's new,
  and installs it for you. The download comes from Shelf's own GitHub releases and must match its
  published SHA-256 fingerprint, or it's deleted and never run. Your settings and keys are kept.
- **Shelf's own permission window** for reading title cards, opening Check Episodes and the other
  "look inside a video" steps, instead of the plain Windows message box. It says what will happen,
  lists the videos, and only a click in that window counts as a yes.
- Long episode names no longer break mid-word in the side panel.

## Done (1.7.3–1.7.4) — housekeeping
- **Up-to-date engine**: Shelf now runs on Electron 44 (was 33), which fixes a dozen known security
  problems in the old version. It also opens faster (about half a second).
- **Smaller download**: the text reader's spare engine copies and browser-only files are left out
  (about 35 MB less unpacked), and only the English language pack ships (Shelf is in English).
- **Pictures from your videos are let go** as soon as the video leaves the list (and on Erase Everything).
- Tidier code: unused styles removed, `npm test` runs every quick test, and the Windows build now checks
  that the *installed* app can read a title card.

## Done (1.7.2)
- **Mark a title card yourself**: when Shelf can't read one (curved letters, a card that's only on
  screen for a moment), go to it in Check Episodes and click **Mark Title Card Here** (or press M),
  then pick the episode. Your mark counts like a card Shelf read, and wins over anything it guessed.
  The Resolve window offers **Mark It Yourself…** for a part without a card, and "One long episode?"
  offers **Mark 2nd Card…**. Tested on the 3 hardest real episodes: all 3 named right after marking.
- **File names like S03E01aE01b** (a half-hour in a/b parts) are now read as episodes, not movies.
- **Fewer false title cards**: a noisy picture no longer passes for a title just because a few
  letters line up (it read "As Seen on TV" in an episode of "The Idiot Box").

## Done (1.7.1)
- **Deep Scan** for the hard ones: when a title card was missed, one click takes a slower, closer look
  (more frames, more sizes, two separate readings must agree before a name is used). About 1–3 minutes
  per video, and it asks first.
- **Faster, sharper reading**: frames are read at a smaller size that turned out to be both faster and
  more accurate; most videos now take 15–25 seconds. Cards that fade in are caught too.
- **Fewer wrong guesses**: tested on 19 real episodes (36 title cards): 30 found by the normal scan,
  2 more by Deep Scan, and none named wrong.

## Done (1.7)
- **Title cards, tested on 10 real episodes** (seasons 3 and 7, plus a special): more card styles are read (dark, coloured,
  white and tilted lettering), wrong matches are gone (garbled text can no longer pass for a title), and reading is
  4–5× faster when both cards are read. A single long episode is no longer padded with a second one; a card between two
  black fades marks a second cartoon even when its lettering can't be read.
- **Side panel**: plain-language problem cards with buttons; each episode shows the title-card frame Shelf read and its
  own **Change**; details folded away.
- **Resolve window**: both title cards side by side, change any part, see the exact file names, and settle it in one
  click (split at the gap, keep one file, or confirm one episode).
- **Check Episodes**: editor-style scrubber (one timeline, instant preview pictures, hover preview, split points dragged by
  their handle, pinch/Ctrl-scroll zoom, J/K/L), a row with every title card, a glass "Jump to" button over the video,
  dark studio look. MKV jumps show the exact frame within about half a second.
- **Splitting fixed**: pieces now start exactly on their keyframe (before, on real videos the second piece could start
  up to ~10 s late and lose its title card).
- **Subtitles follow a split** (SRT, WebVTT, ASS/SSA), times moved per piece; picture subtitles are left alone.
- Live title-card reader animation showing the frame being read.

## Done (1.6)
- **Drag and drop fixed**: dropped files and folders are added (the file locations were being lost).
- **Check Episodes window** (replaces the split window): works on any TV file without scanning;
  One File or Split Into Files; true scrubber (cuts only move with Set Cut Here / Add Cut);
  zoomable timeline with picture strip and overview; frame step, ±1/±5 s, speed; jump between
  title cards; each part shows the frame Shelf read as its title card; clear button feedback;
  instant frame preview for formats that can't play.
- **Episode browser**: season tabs, search across all seasons, keyboard, current episode marked.
- **Side panel**: "Shelf thinks this file is…" with codes, titles and how it knows.
- **Second title cards**: Shelf now looks right after black moments first (found on the first try in testing).

## Done (1.5)
- Live feedback while reading title cards: Queued / Reading N% per video, a done flash, and a progress bar with Stop.
- **Split window**: a half-hour holding two cartoons can be split into one file per cartoon, *only if you choose it*.
  The window plays the video with a timeline, shows Shelf's suggested cut (the black, silent gap before the
  next title card), lets you scrub, play around the cut, step, or click a frame to cut there. Cuts are lossless
  (no re-encoding) and snap to the nearest keyframe. Each part shows the episode Shelf thinks it is, with
  **Change…** to search the show's episodes. Pieces are written at Rename Now, checked, and undoable; the original is kept.
- "Wrong episode? Choose…" in the side panel, to pick any episode by title or number.

## To do next
1. **Other cartoon shows**: test on 2–3 more shows; use the episode list's lengths to know whether a half-hour holds
   2 or 3 shorts (and where to look for each card).
2. **Apply to the whole show**: "Split every half-hour of this show" in one go, reusing the same cut logic per file,
   with a review list before anything is written.
3. **Originals after a split**: optional "Move originals to the Recycle Bin" button after a successful split (never automatic).
4. **Exact cuts** (optional): re-encode only the few seconds around a cut when the nearest keyframe is too far from the gap.
5. ~~**Unreadable title cards**~~ done in 1.7.2 (Mark Title Card Here). Was: let you mark the card's spot
   so Shelf learns where cards are for that show.
6. **HEVC playback in the split window**: falls back to still frames today; could convert a short preview on the fly.
7. **Speed pass**: time start-up, big folders, matching and renaming to make sure nothing got slower.
8. **Mac version**: build and test a macOS app (the code is mostly ready; needs a Mac build in CI).
9. **Code signing** so Windows stops showing "unknown publisher" (needs a paid certificate).
10. **Send to Plex, next**: send several files at once on very fast networks; Wake-on-LAN for a sleeping
    server; check free space per folder when Movies and TV Shows are on different drives.
