/*
 * Shelf — filename parsing and Plex naming.
 * Pure functions with no network or DOM access, so they can be tested in Node.
 */
(function (root) {
  'use strict';

  var VIDEO_EXT = ['mkv', 'mp4', 'm4v', 'avi', 'mov', 'wmv', 'mpg', 'mpeg', 'ts', 'm2ts', 'webm', 'flv', 'divx', 'ogm'];
  var SUB_EXT = ['srt', 'ass', 'ssa', 'sub', 'idx', 'vtt', 'smi'];
  // Music (see music.js), and the synced lyrics that sit next to songs.
  var AUDIO_EXT = ['mp3', 'flac', 'm4a', 'aac', 'alac', 'ogg', 'oga', 'opus', 'wma', 'wav', 'aif', 'aiff', 'ape', 'wv', 'mpc', 'dsf'];
  var LYRICS_EXT = ['lrc'];

  // Words that show up in release names but are never part of a title.
  var JUNK = [
    '2160p', '1080p', '1080i', '720p', '576p', '480p', '360p', '4k', 'uhd', 'hdr', 'hdr10', 'hdr10plus', 'dv', 'dovi', 'sdr',
    'bluray', 'blu-ray', 'bdrip', 'brrip', 'bdremux', 'remux', 'webrip', 'web-dl', 'webdl', 'web', 'hdtv', 'pdtv', 'dsr', 'dvdrip',
    'dvdscr', 'dvd', 'dvd5', 'dvd9', 'hdrip', 'hd', 'sd', 'cam', 'ts', 'telesync', 'vhsrip', 'laserdisc',
    'x264', 'x265', 'h264', 'h265', 'h-264', 'h-265', 'hevc', 'avc', 'xvid', 'divx', 'av1', 'vp9', '10bit', '8bit', '12bit',
    'aac', 'aac2', 'ac3', 'eac3', 'dts', 'dts-hd', 'dtshd', 'truehd', 'atmos', 'flac', 'mp3', 'opus', 'dd', 'dd5', 'ddp', 'ddp5', 'dd2', '5.1', '7.1', '2.0',
    'proper', 'repack', 'rerip', 'internal', 'limited', 'remastered', 'restored', 'extended', 'unrated', 'uncut', 'theatrical',
    'imax', 'criterion', 'multi', 'multisubs', 'subbed', 'dubbed', 'dual', 'nf', 'amzn', 'dsnp', 'hmax', 'atvp', 'hulu', 'pcok',
    'complete', 'readnfo', 'nfo', 'sample'
  ];
  var JUNK_SET = {};
  JUNK.forEach(function (w) { JUNK_SET[w] = true; });

  // Subtitle languages: [ISO 639-1 (what Plex reads), ISO 639-2/B, 639-2/T, English name, other common spellings].
  // Regional tags (pt-BR, es-419, zh-Hans, …) are read too and named with the base language, which is what
  // Plex recognises. ("hi" is left out on purpose: in subtitle names it nearly always means "hearing impaired".)
  var LANG_TABLE = [
    'en eng eng english', 'es spa spa spanish espanol castellano latino', 'fr fre fra french francais', 'de ger deu german deutsch',
    'it ita ita italian italiano', 'pt por por portuguese portugues pob pb ptbr', 'nl dut nld dutch nederlands flemish',
    'ja jpn jpn japanese', 'ko kor kor korean', 'zh chi zho chinese chs cht cmn yue mandarin cantonese', 'ru rus rus russian',
    'sv swe swe swedish', 'da dan dan danish', 'no nor nor norwegian nob nno', 'fi fin fin finnish', 'pl pol pol polish',
    'ar ara ara arabic', 'he heb heb hebrew', 'tr tur tur turkish', 'el gre ell greek', 'cs cze ces czech', 'sk slo slk slovak',
    'hu hun hun hungarian', 'ro rum ron romanian', 'bg bul bul bulgarian', 'hr hrv hrv croatian', 'sr srp srp serbian',
    'sl slv slv slovenian', 'uk ukr ukr ukrainian', 'et est est estonian', 'lv lav lav latvian', 'lt lit lit lithuanian',
    'is ice isl icelandic', 'ga gle gle irish', 'cy wel cym welsh', 'ca cat cat catalan', 'eu baq eus basque', 'gl glg glg galician',
    'th tha tha thai', 'vi vie vie vietnamese', 'id ind ind indonesian', 'ms may msa malay', 'tl tgl tgl tagalog filipino fil',
    'fa per fas persian farsi', 'ur urd urd urdu', 'bn ben ben bengali', 'ta tam tam tamil', 'te tel tel telugu', 'ml mal mal malayalam',
    'kn kan kan kannada', 'mr mar mar marathi', 'pa pan pan punjabi', 'gu guj guj gujarati', 'si sin sin sinhala', 'ne nep nep nepali',
    'hy arm hye armenian', 'ka geo kat georgian', 'az aze aze azerbaijani', 'kk kaz kaz kazakh', 'uz uzb uzb uzbek',
    'mk mac mkd macedonian', 'sq alb sqi albanian', 'bs bos bos bosnian', 'be bel bel belarusian', 'af afr afr afrikaans',
    'sw swa swa swahili', 'am amh amh amharic', 'km khm khm khmer', 'lo lao lao lao', 'my bur mya burmese', 'mn mon mon mongolian',
    'la lat lat latin', 'eo epo epo esperanto'
  ];
  // Two-letter codes that are also everyday English words at the end of a title ("…What.It.Is.srt") are
  // only read in their three-letter form.
  var LANG_AMBIGUOUS = { is: 1, be: 1, am: 1, my: 1, la: 1, id: 1 };
  var LANGS = {};
  LANG_TABLE.forEach(function (row) {
    var w = row.split(' ');
    w.forEach(function (k, i) { if (!LANGS[k] && !(i === 0 && LANG_AMBIGUOUS[k])) LANGS[k] = w[0]; });
  });
  // "pt-BR", "pt_br", "zh-Hans", "es-419", "en-US": the base language, if the base is one we know.
  function langOf(token) {
    var t = String(token || '').toLowerCase().replace(/_/g, '-');
    if (LANGS[t]) return LANGS[t];
    var m = /^([a-z]{2,3})-(?:[a-z]{2}|\d{3}|[a-z]{4})$/.exec(t);
    return m && LANGS[m[1]] ? LANGS[m[1]] : null;
  }
  var SUB_FLAGS = ['forced', 'sdh', 'cc', 'hi'];

  function cleanSpaces(s) {
    return s.replace(/\s+/g, ' ').replace(/^[\s\-–—:,.]+|[\s\-–—:,.]+$/g, '').trim();
  }

  function titleCase(s) {
    // Only touch names that are entirely lower or upper case; keep "McCabe", "iCarly" etc. as typed.
    if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s;
    var small = { a: 1, an: 1, and: 1, as: 1, at: 1, but: 1, by: 1, for: 1, from: 1, 'in': 1, into: 1, nor: 1, of: 1, on: 1, or: 1, the: 1, to: 1, vs: 1, with: 1 };
    return s.toLowerCase().split(' ').map(function (w, i) {
      if (i > 0 && small[w]) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
  }

  // "The Office US" / "Shameless (UK)" → title + country. Lower-case "us" is left alone,
  // so "This Is Us" stays "This Is Us".
  var COUNTRY = { US: 'US', UK: 'GB', GB: 'GB', AU: 'AU', NZ: 'NZ', CA: 'CA', IE: 'IE' };
  function splitCountry(title) {
    var m = title.match(/^(.+?)\s+\(?(US|UK|GB|AU|NZ|CA|IE|uk|au|nz)\)?$/);
    if (!m || !/\S/.test(m[1])) return { title: title, country: null };
    return { title: cleanSpaces(m[1]), country: COUNTRY[m[2].toUpperCase()] };
  }

  // Cut a string at the first release-junk word. Returns { text, resolution }.
  function stripJunk(s, keepFirst) {
    var words = s.split(' ');
    var out = [];
    var resolution = null;
    for (var i = 0; i < words.length; i++) {
      var w = words[i].toLowerCase().replace(/[\[\]()]/g, '');
      if (/^(2160|1080|720|576|480|360)[pi]$/.test(w) && !resolution) resolution = w.replace('i', 'p');
      if (w === '4k' && !resolution) resolution = '2160p';
      // (Never the first word: a film can be called "Web" or "Cam".)
      var junk = JUNK_SET[w] || /^(x|h)\.?26[45]$/.test(w);
      if (junk && (i > 0 || !keepFirst || /^(\d{3,4}[pi]|4k)$/.test(w))) break;
      out.push(words[i]);
    }
    // Pick up a resolution even if it appears after the cut.
    if (!resolution) {
      var m = s.match(/\b(2160|1080|720|576|480)[pi]\b/i);
      if (m) resolution = m[1] + 'p';
    }
    return { text: out.join(' '), resolution: resolution };
  }

  // Where the video came from, read from release words like "BluRay", "WEB-DL", "HDTV".
  // Checked in order: the first that fits wins.
  var SOURCES = [
    [/\b(?:bd|blu-?ray|br)?\s?remux\b/i, 'Remux'],
    [/\b(?:blu-?ray|blu ray|bdrip|brrip|bd25|bd50|bluray)\b/i, 'BluRay'],
    [/\b(?:web-?dl|web dl)\b/i, 'WEB-DL'],
    [/\b(?:web-?rip|web rip)\b/i, 'WEBRip'],
    [/\b(?:hdtv|pdtv|sdtv|dsr|tvrip)\b/i, 'HDTV'],
    [/\b(?:dvd-?rip|dvdr|dvd5|dvd9|dvd)\b/i, 'DVD'],
    [/\bhd-?rip\b/i, 'HDRip'],
    [/\bweb\b/i, 'WEB'],
    [/\bvhs(?:rip)?\b/i, 'VHS']
  ];
  function detectSource(tail) {
    for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i][0].test(tail)) return SOURCES[i][1];
    return null;
  }
  function detectHdr(tail) {
    if (/\b(?:dv|dovi|dolby vision)\b/i.test(tail)) return 'DV';
    if (/\bhdr(?:10\+?|10plus)?\b/i.test(tail)) return 'HDR';
    return null;
  }

  /** "1080p BluRay", "2160p WEB-DL HDR", or '' if the name doesn't say. */
  function qualityLabel(parsed) {
    if (!parsed) return '';
    return [parsed.resolution, parsed.source, parsed.hdr].filter(Boolean).join(' ');
  }

  // For a show name (before S01E01) junk is rare and only ever at the end: "Show 1080p S01E01".
  // So "The Dark Web" keeps its last word.
  function stripTrailingJunk(s) {
    var words = s.split(' ');
    var resolution = null;
    while (words.length > 1) {
      var w = words[words.length - 1].toLowerCase().replace(/[\[\]()]/g, '');
      if (!/^((2160|1080|720|576|480|360)[pi]|4k|uhd|[xh]\.?26[45]|hevc|avc|xvid|10bit|hdr|bluray|web-dl|webrip|hdtv)$/.test(w)) break;
      if (/^(2160|1080|720|576|480|360)[pi]$/.test(w)) resolution = w.replace('i', 'p');
      words.pop();
    }
    return { text: words.join(' '), resolution: resolution };
  }

  /** A subtitle's name without its extension, minus ".en", ".forced", ".eng.sdh", ".pt-BR" at the end. */
  function peelSubtitle(base) {
    var lang = null, flags = [];
    for (var k = 0; k < 3; k++) {
      var dot = base.lastIndexOf('.');
      if (dot <= 0) break;
      var tok = base.slice(dot + 1).toLowerCase();
      if (!/^[a-z0-9_-]{2,12}$/.test(tok)) break;
      var lg = langOf(tok);
      if (lg && !lang) { lang = lg; base = base.slice(0, dot); continue; }
      if (SUB_FLAGS.indexOf(tok) >= 0) { flags.unshift(tok === 'hi' ? 'sdh' : tok); base = base.slice(0, dot); continue; }
      break;
    }
    return { base: base, lang: lang, flags: flags };
  }

  // ---- Editions and split movies (Plex: "{edition-Director's Cut}", "Movie (2008) - pt1") ----
  var ED_WORDS = "director'?s cut|directors cut|final cut|extended(?: (?:edition|cut|version))?|special edition|" +
    "ultimate (?:edition|cut)|unrated(?: (?:edition|cut|version))?|uncut|theatrical(?: (?:cut|edition|version))?|" +
    "imax(?: edition)?|collector'?s edition|\\d{1,3}(?:st|nd|rd|th) anniversary edition|anniversary edition|" +
    'criterion(?: collection| edition)?';
  var ED_TAIL = new RegExp('\\b(?:the )?(' + ED_WORDS + ')\\b', 'i');
  var ED_STRONG = /\b(director'?s cut|directors cut|(?:extended|special|ultimate|unrated|collector'?s|anniversary|imax) (?:edition|cut)|theatrical cut)\b/i;
  var PART_ANY = /\b(cd|disc|disk)[ ._-]?([1-9])\b/i;
  var PART_WORD = /\b(part|pt|cd|disc|disk)[ ._-]?([1-9])\b/i;
  function editionLabel(raw) {
    var t = String(raw).toLowerCase().replace(/\s+/g, ' ').trim()
      .replace(/^directors cut$/, "director's cut").replace(/^collectors edition$/, "collector's edition")
      .replace(/^criterion(?: collection| edition)?$/, 'criterion');
    return t.split(' ').map(function (w) { return w === 'imax' ? 'IMAX' : w.charAt(0).toUpperCase() + w.slice(1); }).join(' ').slice(0, 32);
  }

  function splitExt(name) {
    var i = name.lastIndexOf('.');
    if (i <= 0) return { base: name, ext: '' };
    var ext = name.slice(i + 1).toLowerCase();
    if (!/^[a-z0-9]{2,6}$/.test(ext)) return { base: name, ext: '' };
    return { base: name.slice(0, i), ext: ext };
  }

  /**
   * Work out what a file probably is from its name alone.
   * Returns { kind: 'movie'|'episode'|'unknown', title, year, season, episode, episodeTitle,
   *           resolution, ext, isSubtitle, lang, subFlags }
   */
  function parseFilename(fileName) {
    var parts = splitExt(fileName);
    var ext = parts.ext;
    var base = parts.base;
    var isSubtitle = SUB_EXT.indexOf(ext) >= 0;
    var lang = null;
    var subFlags = [];

    if (isSubtitle) {
      var peeled = peelSubtitle(base);
      base = peeled.base; lang = peeled.lang; subFlags = peeled.flags;
    }

    // An edition already written Plex's way: "Blade Runner (1982) {edition-Final Cut}".
    var edTag = /\{edition-([^}]{1,40})\}/i.exec(base);
    // Normalise separators. Keep hyphens inside words (Spider-Man) but split "Show-S01E01".
    var s = base
      .replace(/[_]+/g, ' ')
      .replace(/(\d)\.(?=\d\b)/g, '$1\x00')  // keep decimals like "5.1" or "7.1", not "Season.1" or "Story.2"
      .replace(/\./g, ' ')
      .replace(/\x00/g, '.')
      .replace(/\[[^\]]*\]/g, function (m) {  // drop [group] tags, but keep a [1999] year
        return /^\[(19|20)\d{2}\]$/.test(m) ? ' ' + m.slice(1, -1) + ' ' : ' ';
      })
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    // Strip Convert Videos / encoder tags in trailing parentheses ("... [h264]-RCVR (HEVC)", "... (H.264 720p)")
    // before stripping trailing release groups, so "-RCVR" isn't trapped inside the episode title.
    var trailingEnc = '';
    s = s.replace(/\s*\(((?:hevc|h[.\s]?26[45]|x26[45]|av1|vp9|avc|10bit|8bit|hdr10?(?:plus)?|(?:2160|1080|720|576|480|360)[pi]|4k)(?:\s+(?:hevc|h[.\s]?26[45]|x26[45]|av1|vp9|avc|10bit|8bit|hdr10?(?:plus)?|(?:2160|1080|720|576|480|360)[pi]|4k))*)\)\s*$/i, function (m, inner) {
      trailingEnc = inner.trim().replace(/\bh\s+(26[45])\b/ig, 'h$1');
      return '';
    });
    // Release group at the end ("... x264-GROUP", "... [h264]-RCVR"): only strip when the hyphen follows a
    // dropped bracket tag (space before "-") or a release tag, year or episode number, so hyphenated titles
    // ("Spider-Man", "X-Men", "Wall-E") stay whole.
    s = s.replace(/(?:\s+|([^\s]+))-([A-Za-z0-9]+)$/, function (m, prev, grp) {
      if (/\d{3,4}p/i.test(grp) || /^(dl|rip|ray|hd|e?\d{1,3}|s\d{1,2}e\d{1,3}|\d{1,2}x\d{2,3}|(19|20)\d{2})$/i.test(grp)) return m;
      if (!prev) return '';
      var w = prev.toLowerCase().replace(/[\[\]()]/g, '');
      var isTag = JUNK_SET[w] || /^(x|h)\.?26[45]$/.test(w) || /^26[45]$/.test(w) ||
        /^(19|20)\d{2}$/.test(w) || /^s\d{1,2}e\d{1,3}$/i.test(w) || /^\d{1,2}x\d{2,3}$/i.test(w) ||
        /(2160|1080|720|576|480|360)[pi]$/.test(w) || /(ddp?|aac|ac3|eac3|dts|ma|flac)?[257]\.[01]$/.test(w);
      return isTag ? prev : m;
    });
    if (trailingEnc) s = s + ' ' + trailingEnc;

    var result = {
      kind: 'unknown', title: '', year: null, season: null, episode: null, episodeEnd: null, episodeTitle: '',
      airdate: null, country: null, resolution: null, source: null, hdr: null,
      ext: ext, isSubtitle: isSubtitle, lang: lang, subFlags: subFlags,
      isVideo: VIDEO_EXT.indexOf(ext) >= 0,
      isAudio: AUDIO_EXT.indexOf(ext) >= 0, isLyrics: LYRICS_EXT.indexOf(ext) >= 0
    };
    // Quality words are only read from the part AFTER the title, so a film called "Web" stays a title.
    function setQuality(tail) {
      result.source = result.source || detectSource(tail);
      result.hdr = result.hdr || detectHdr(tail);
    }
    function showPart(before) {
      var yearIn = before.match(/\(?\b(19[2-9]\d|20[0-4]\d)\b\)?\s*$/);
      if (yearIn) { result.year = parseInt(yearIn[1], 10); before = before.slice(0, yearIn.index); }
      var showJ = stripTrailingJunk(cleanSpaces(before.replace(/[()]/g, ' ')));
      setQuality(cleanSpaces(before.replace(/[()]/g, ' ')).slice(showJ.text.length));
      var c = splitCountry(cleanSpaces(showJ.text));
      result.country = c.country;
      result.title = titleCase(c.title);
      return showJ;
    }

    // --- TV patterns -------------------------------------------------------
    var tvPatterns = [
      // S01E02, S01 E02, S01E02E03, S01E02-03, S01E02 & S01E03, and half-hours split in a/b: S03E01a, S03E01aE01b, S03E03bE03a
      /\bS(\d{1,2})\s?[-.]?\s?E(\d{1,3})(?:[ab](?=[_\s.\-]|E\d|$))?(?:\s?-?\s?E(\d{1,3})(?:[ab](?=[_\s.\-]|$))?|-(\d{1,3})\b|\s?[-&+]\s?S\d{1,2}E(\d{1,3})|\s?[&+]\s?E(\d{1,3}))?(?:\b|(?=_))/i,
      // 1x02, 1x02-03, 1x02-1x03, 1x02 & 1x03, 1x02 - 1x03
      /\b(\d{1,2})x(\d{2,3})(?:-?(?:\d{1,2}x)?(\d{2,3})|\s?[&+]\s?(?:\d{1,2}x)?(\d{2,3})|\s-\s\d{1,2}x(\d{2,3}))?\b/i,
      /\bSeason\s?(\d{1,2})\s?[-,]?\s?Episode\s?(\d{1,3})\b/i                    // Season 1 Episode 2
    ];
    for (var t = 0; t < tvPatterns.length; t++) {
      var m = s.match(tvPatterns[t]);
      if (m) {
        var before = s.slice(0, m.index).replace(/[\s\-–]+$/, '');
        var after = s.slice(m.index + m[0].length);
        var end = parseInt(m[3] || m[4] || m[5] || m[6], 10);
        // A longer run: "S01E01-E02-E03", "S01E01E02E03".
        for (var more; t === 0 && end && (more = /^\s?-?\s?E(\d{1,3})(?![a-z\d])/i.exec(after)) && +more[1] === end + 1;) { end = +more[1]; after = after.slice(more[0].length); }
        var showJ = showPart(before);
        var epText = cleanSpaces(after.replace(/^\s*[-–]\s*/, ''));
        var epJ = stripJunk(epText);
        setQuality(epText.slice(epJ.text.length));
        result.kind = 'episode';
        result.season = parseInt(m[1], 10);
        result.episode = parseInt(m[2], 10);
        if (end > result.episode && end - result.episode < 10) result.episodeEnd = end;
        // "S03E01aE01b": the name itself says the file holds two cartoons.
        if (t === 0 && /E\d{1,3}[ab]\s?-?\s?E\d{1,3}[ab]/i.test(m[0])) result.halves = 2;
        result.episodeTitle = titleCase(cleanSpaces(epJ.text));
        // One episode cut in two files, named Plex's way: "S07E09 - Truth or Square - pt1".
        var ptm = /(?:^|\s[-–]\s)pt([1-9])$/i.exec(cleanSpaces(epJ.text));
        if (ptm) result.part = 'pt' + ptm[1];
        result.resolution = epJ.resolution || showJ.resolution;
        return result;
      }
    }

    // A season and no episode: "Show.S07.mkv", and the copies Windows makes of one name, "Show.S07 (3).mkv".
    // Which episode it is is left to its title cards, or to you. (That "(3)" only counts copies, so it isn't
    // read as the episode.)
    var so = /\bS(\d{1,2})\b(?:\s*\(\d{1,3}\))?/i.exec(s);
    if (so && so.index > 0 && /[a-z]/i.test(s.slice(0, so.index)) && !stripJunk(cleanSpaces(s.slice(so.index + so[0].length).replace(/[()\[\]]/g, ' '))).text) {
      var sShow = showPart(s.slice(0, so.index).replace(/[\s\-–]+$/, ''));
      var sRest = s.slice(so.index + so[0].length);
      setQuality(sRest);
      result.kind = 'episode';
      result.season = parseInt(so[1], 10);
      result.resolution = stripJunk(cleanSpaces(sRest.replace(/[()\[\]]/g, ' '))).resolution || sShow.resolution;
      return result;
    }

    // Daily shows: "The Daily Show 2024.01.15"
    var dm = s.match(/\b((?:19|20)\d{2})[ .-](0[1-9]|1[0-2])[ .-](0[1-9]|[12]\d|3[01])\b/);
    if (dm && dm.index > 0) {
      var dShow = showPart(s.slice(0, dm.index).replace(/[\s\-–]+$/, ''));
      var dRest = cleanSpaces(s.slice(dm.index + dm[0].length).replace(/^\s*[-–]\s*/, ''));
      var dJ = stripJunk(dRest);
      setQuality(dRest.slice(dJ.text.length));
      result.kind = 'episode';
      result.airdate = dm[1] + '-' + dm[2] + '-' + dm[3];
      result.episodeTitle = titleCase(cleanSpaces(dJ.text));
      result.resolution = dJ.resolution || dShow.resolution;
      return result;
    }

    // Anime and other shows numbered from the first episode: "[SubsPlease] One Piece - 1085 (1080p)",
    // "Frieren - Beyond Journey's End - 05 [1080p]". The number is counted from the start of the show
    // and turned into a season and episode with the show's episode list (resolveEpisode).
    var am = /^(.+?)\s[-–]\s(\d{2,4})(?:v\d)?(?=\s*$|\s*[(\[]|\s+(?:\d{3,4}p|[-–]\s))/i.exec(s);
    if (am && !(am[2].length === 4 && /^(19[2-9]\d|20[0-4]\d)$/.test(am[2])) && /[a-z]/i.test(am[1])) {
      var aShow = showPart(am[1].replace(/[\s\-–]+$/, ''));
      var aRest = s.slice(am.index + am[0].length);
      setQuality(aRest);
      result.kind = 'episode';
      result.absolute = parseInt(am[2], 10);
      result.episode = result.absolute;
      result.resolution = stripJunk(cleanSpaces(aRest.replace(/[()\[\]]/g, ' '))).resolution || aShow.resolution;
      if (!result.resolution) { var arm = base.match(/(?:^|[^0-9])(2160|1080|720|576|480)p/i); if (arm) result.resolution = arm[1] + 'p'; }
      return result;
    }

    // --- Movie -------------------------------------------------------------
    // The year is the LAST plausible 4-digit year that isn't the very first word
    // (so "2001 A Space Odyssey 1968" works, and "1917 (2019)" too).
    var yearRe = /(?:^|[\s(])((?:19[0-9]|20[0-4])\d)(?=$|[\s)])/g;
    var ym, lastYear = null;
    while ((ym = yearRe.exec(s)) !== null) {
      var startIdx = ym.index + ym[0].indexOf(ym[1]);
      if (startIdx === 0) continue;
      lastYear = { year: parseInt(ym[1], 10), index: startIdx };
    }
    var titlePart = s;
    // Editions ("Final Cut", "Director's Cut", "Extended Edition") and parts of a split movie ("cd1", "pt2"),
    // so two versions of a film, or its two halves, never get the same name. After the year, the usual
    // words count; before it, only unmistakable ones ("The Final Cut" is also a film's title).
    result.edition = edTag ? cleanSpaces(edTag[1]).slice(0, 32) : null;
    var tail = lastYear ? s.slice(lastYear.index + 4) : '';
    var edAfter = lastYear && ED_TAIL.exec(tail);
    var edBefore = ED_STRONG.exec(lastYear ? s.slice(0, lastYear.index) : s);
    if (!result.edition && (edAfter || edBefore)) result.edition = editionLabel((edAfter || edBefore)[1]);
    if (edBefore) s = s.slice(0, edBefore.index) + ' ' + s.slice(edBefore.index + edBefore[0].length);
    // "cd1" / "disc 2" anywhere; "part2" / "pt.2" only after the year ("Deathly Hallows Part 1 (2010)" is a title).
    var pm = PART_ANY.exec(s), pAt = pm ? pm.index : -1;
    if (!pm && lastYear) {
      var pw = PART_WORD.exec(s.slice(lastYear.index + 4));
      if (pw) { pm = pw; pAt = lastYear.index + 4 + pw.index; }
    }
    if (pm) {
      var pk = pm[1].toLowerCase();
      result.part = (pk === 'disk' ? 'disc' : pk === 'part' ? 'pt' : pk) + parseInt(pm[2], 10);
      s = s.slice(0, pAt) + ' ' + s.slice(pAt + pm[0].length);
    }
    // (Find the year again: taking words out moved it.)
    if (edBefore || pm) {
      lastYear = null; yearRe.lastIndex = 0;
      while ((ym = yearRe.exec(s)) !== null) {
        var startIdx2 = ym.index + ym[0].indexOf(ym[1]);
        if (startIdx2 === 0) continue;
        lastYear = { year: parseInt(ym[1], 10), index: startIdx2 };
      }
    }
    titlePart = s;
    if (lastYear) {
      result.year = lastYear.year;
      titlePart = s.slice(0, lastYear.index);
      var rest = stripJunk(s.slice(lastYear.index + 4));
      result.resolution = rest.resolution;
      setQuality(s.slice(lastYear.index + 4));
    }
    var cleanTitlePart = cleanSpaces(titlePart.replace(/[()]/g, ' '));
    var tj = stripJunk(cleanTitlePart, true);
    setQuality(cleanTitlePart.slice(tj.text.length));
    result.title = titleCase(cleanSpaces(tj.text));
    result.resolution = result.resolution || tj.resolution;
    if (!result.resolution) {
      var rm = s.match(/\b(2160|1080|720|576|480)p\b/i);
      if (rm) result.resolution = rm[1] + 'p';
    }
    result.kind = result.title ? 'movie' : 'unknown';
    // "Show - Episode Title" with no episode number: could be a TV episode. Shelf checks that
    // show's episode list for that title before treating it as one (so "Mission: Impossible -
    // Fallout" stays a movie).
    var dash = cleanTitlePart.split(/\s[-–—]\s/);
    if (dash.length >= 2) {
      var left = cleanSpaces(dash[0]), right = stripJunk(cleanSpaces(dash.slice(1).join(' - '))).text;
      if (left.length >= 2 && cleanSpaces(right).length >= 2) {
        var lc = splitCountry(left);
        result.altTv = { show: titleCase(lc.title), country: lc.country, episodeTitle: titleCase(cleanSpaces(right)) };
      }
    }
    return result;
  }

  /**
   * Like parseFilename, but also looks at the folders the file sits in (nearest last), for
   * libraries like "Breaking Bad (2008)/Season 1/01 - Pilot.mkv".
   */
  var SEASON_DIR = /^(?:season|series|saison|staffel|temporada)[\s._-]*(\d{1,3})\b|^s(\d{1,2})$|^(specials?|extras)$/i;
  // ---- The same episode in more than one file ----
  // (A library where some half-hours are one file and some were split by hand, or a file copied twice.)
  // files: [{ remote, name, relPath: 'TV Shows/Show/Season 1/x.mkv', size }] from Fix My Plex Library.
  // Returns the groups of videos of one show that share an episode (and the ones sharing with those):
  // [{ show, season, eps: [1, 2], files: [{ remote, name, size, eps: [1, 2] }] }].
  function findDuplicates(files) {
    var norm = function (s) { return String(s || '').toLowerCase().replace(/[{\[](?:tmdb|tvdb|imdb)-[^}\]]*[}\]]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ''); };
    var vids = [];
    (files || []).forEach(function (f) {
      var segs = String(f.relPath || f.name || '').split('/');
      if (segs[0] !== 'TV Shows' || segs.length < 2) return;
      var p = parsePath(f.name || segs[segs.length - 1], segs.slice(1, -1));
      if (!p.isVideo || p.kind !== 'episode' || p.season == null || p.episode == null) return;
      var end = p.episodeEnd && p.episodeEnd > p.episode && p.episodeEnd - p.episode < 10 ? p.episodeEnd : p.episode;
      var eps = [];
      for (var n = p.episode; n <= end; n++) eps.push(n);
      vids.push({ f: f, show: norm(p.title) || norm(segs[1]), title: p.title || segs[1], season: p.season, eps: eps, part: p.part || '' });
    });
    var parent = vids.map(function (v, i) { return i; });
    var root = function (i) { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    var owner = {};
    vids.forEach(function (v, i) {
      // ("- pt1" and "- pt2" are the two halves of one episode, not copies of it: never offered as duplicates.)
      v.eps.forEach(function (n) { var k = v.show + '|' + v.season + '|' + n + '|' + v.part; if (k in owner) parent[root(i)] = root(owner[k]); else owner[k] = i; });
    });
    var by = {};
    vids.forEach(function (v, i) { var r = root(i); (by[r] = by[r] || []).push(v); });
    return Object.keys(by).map(function (k) { return by[k]; }).filter(function (g) { return g.length > 1; }).map(function (g) {
      var all = {};
      g.forEach(function (v) { v.eps.forEach(function (n) { all[n] = 1; }); });
      return {
        show: g[0].title, season: g[0].season, eps: Object.keys(all).map(Number).sort(function (a, b) { return a - b; }),
        files: g.map(function (v) { return { remote: v.f.remote, name: v.f.name, size: v.f.size || 0, eps: v.eps }; })
          .sort(function (a, b) { return a.eps[0] - b.eps[0] || b.eps.length - a.eps.length || String(a.name).localeCompare(String(b.name)); })
      };
    }).sort(function (a, b) { return String(a.show).localeCompare(String(b.show)) || a.season - b.season || a.eps[0] - b.eps[0]; });
  }
  // Which files of a group to keep: every episode once, as files holding more than one ('together') or one file
  // per episode ('separate'); of two copies of the same, the bigger. Returns their `remote`s.
  function keepFor(group, pref) {
    var order = group.files.slice().sort(function (a, b) {
      return (pref === 'separate' ? a.eps.length - b.eps.length : b.eps.length - a.eps.length) || b.size - a.size;
    });
    var have = {}, keep = [];
    var take = function (f) { keep.push(f.remote); f.eps.forEach(function (n) { have[n] = 1; }); };
    // First the ones that don't overlap what's kept; then, for anything still missing, the file adding least again.
    order.forEach(function (f) { if (f.eps.every(function (n) { return !have[n]; })) take(f); });
    group.eps.forEach(function (n) {
      if (have[n]) return;
      var best = order.filter(function (f) { return keep.indexOf(f.remote) < 0 && f.eps.indexOf(n) >= 0; })
        .sort(function (a, b) { return a.eps.filter(function (x) { return have[x]; }).length - b.eps.filter(function (x) { return have[x]; }).length; })[0];
      if (best) take(best);
    });
    return keep;
  }

  function parsePath(fileName, folders) {
    folders = (folders || []).filter(function (f) { return f && !/^[a-z]:$/i.test(f); });
    var r = parseFolders(fileName, folders);
    var ids = idsFor(fileName, folders, r);
    if (ids) r.ids = ids;
    return r;
  }

  // "Lost (2004) {tvdb-73739}", "The Matrix (1999) {tmdb-603}": the name already says exactly which
  // show or movie it is (Plex's own naming, and Shelf's). Looked for in the file name, then in the
  // show's folder (for an episode) or the folder the file sits in (for a movie).
  function idsIn(s) {
    var tm = /\{tmdb-(\d{1,9})\}/i.exec(s || ''), tv = /\{tvdb-(\d{1,9})\}/i.exec(s || ''), im = /\{imdb-(tt\d{7,9})\}/i.exec(s || '');
    if (!tm && !tv && !im) return null;
    var y = /\((19\d{2}|20\d{2})\)/.exec(s);
    var ids = { tmdb: tm ? parseInt(tm[1], 10) : null, tvdb: tv ? parseInt(tv[1], 10) : null, year: y ? parseInt(y[1], 10) : null };
    if (im) ids.imdb = im[1].toLowerCase();
    return ids;
  }
  function idsFor(fileName, folders, r) {
    if (!(r.isVideo || r.isSubtitle)) return null;
    var own = idsIn(fileName);
    if (own) return own;
    var dirs = folders.slice(-3);
    if (r.kind === 'episode') {
      while (dirs.length && SEASON_DIR.test(dirs[dirs.length - 1].trim())) dirs.pop();
    }
    return dirs.length ? idsIn(dirs[dirs.length - 1]) : null;
  }

  function parseFolders(fileName, folders) {
    var r = parseFilename(fileName);
    if (!folders.length || !(r.isVideo || r.isSubtitle)) return r;

    var seasonAt = -1, folderSeason = null;
    for (var i = folders.length - 1; i >= 0 && i >= folders.length - 2; i--) {
      var sm = folders[i].trim().match(SEASON_DIR);
      if (sm) { seasonAt = i; folderSeason = sm[3] ? 0 : parseInt(sm[1] || sm[2], 10); break; }
    }
    var showDir = seasonAt > 0 ? folders[seasonAt - 1] : seasonAt === -1 ? folders[folders.length - 1] : null;

    // "Season 2/E05.mkv", "Season 2/05 - Title.mkv", "Season 2/Episode 5.mkv"
    if (r.kind !== 'episode' && seasonAt >= 0) {
      var base = splitExt(fileName).base;
      if (r.isSubtitle) base = peelSubtitle(base).base;
      base = base.replace(/[._]+/g, ' ').trim();
      var em = base.match(/^(?:e|ep|episode)\s*(\d{1,3})\b/i) || base.match(/\b(?:e|ep|episode)\s*(\d{1,3})\b/i) || base.match(/^(\d{1,3})(?=$|\s|-)/);
      if (em) {
        var restEp = cleanSpaces(base.slice(em.index + em[0].length).replace(/^\s*[-–]\s*/, ''));
        var rj = stripJunk(restEp);
        r.kind = 'episode';
        r.title = '';
        r.year = null;
        r.season = folderSeason;
        r.episode = parseInt(em[1], 10);
        r.episodeTitle = titleCase(cleanSpaces(rj.text));
        r.resolution = r.resolution || rj.resolution;
      }
    }
    // A video in a season's folder with no episode number in its name ("Cake Boss/Season 1/Cake Boss - recording A.mkv",
    // or a release folder "Cake Boss S01/Cake Boss - The Big Day.mkv") is still one of the show's episodes: which one
    // is worked out from its title if it gives one, or from what's in the video (title cards, or what's said).
    // (A plain folder, "Harry Potter/Harry Potter and the Chamber of Secrets.mkv", says nothing of seasons: a movie.)
    if (r.kind !== 'episode' && (r.isVideo || r.isSubtitle) && showDir) {
      var relSeason = seasonAt >= 0 ? folderSeason : null;
      if (seasonAt === -1) {
        var rm = showDir.match(/[\s._-](?:S(\d{1,2})|Season[\s._]?(\d{1,2}))(?:[\s._-].*)?$/i);
        if (rm) relSeason = parseInt(rm[1] || rm[2], 10);
      }
      if (relSeason != null) {
        var nb = splitExt(fileName).base;
        if (r.isSubtitle) nb = peelSubtitle(nb).base;
        nb = cleanSpaces(nb.replace(/[._]+/g, ' '));
        var showWords = normalizeForCompare(showDir.replace(/[\s._-]+(?:S\d{1,2}|Season[\s._]?\d{1,2})(?:[\s._-].*)?$/i, '').replace(/\s*[({[].*$/, ''));
        // The show's name at the start of the file's name is left out of the episode's title.
        var words = nb.split(/\s+/), k = 0, acc = '';
        for (var wi = 0; wi < words.length; wi++) {
          acc = normalizeForCompare(words.slice(0, wi + 1).join(' '));
          if (acc === showWords) { k = wi + 1; break; }
          if (showWords.indexOf(acc) !== 0) break;
        }
        var rest = stripJunk(cleanSpaces(words.slice(k).join(' ').replace(/^\s*[-–:]+\s*/, '')));
        r.kind = 'episode';
        r.title = '';
        r.year = null;
        r.season = relSeason;
        r.episode = null;
        r.episodeTitle = titleCase(cleanSpaces(rest.text));
        r.resolution = r.resolution || rest.resolution;
      }
    }
    if (r.kind !== 'episode' || !showDir) return r;

    // The show folder fills in what the file name doesn't say: the title, year or country.
    // Release folders like "The.Office.US.S02.1080p.WEB-DL" → "The.Office.US"
    var dirName = showDir.replace(/[\s._-]+(?:S\d{1,2}(?:E\d+)?|Season[\s._]?\d{1,2})(?:[\s._-].*)?$/i, '');
    var sp = parseFilename(dirName + '.mkv');
    if (!sp.title) return r;
    var c = splitCountry(cleanSpaces(sp.title));
    if (!c.country) c = splitCountry(cleanSpaces(dirName.replace(/[._]+/g, ' ').replace(/\s*\(?(?:19|20)\d{2}\)?\s*$/, '')));
    var showTitle = c.country ? titleCase(c.title) : sp.title;
    if (!r.title) {
      r.title = showTitle;
      r.titleFromFolder = true;
      r.year = r.year || sp.year;
      r.country = r.country || c.country;
    } else if (titleSimilarity(r.title, showTitle) >= 0.9 || titleSimilarity(r.title, sp.title) >= 0.9) {
      r.year = r.year || sp.year;
      r.country = r.country || c.country;
    }
    if (r.season === null && folderSeason !== null) r.season = folderSeason;
    if (!r.source) r.source = sp.source;
    if (!r.resolution) r.resolution = sp.resolution;
    return r;
  }

  // --- Similarity -----------------------------------------------------------
  function normalizeForCompare(s) {
    return (s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9 ]+/g, ' ')
      .replace(/^(the|a|an) /, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    var prev = new Array(b.length + 1);
    for (var j = 0; j <= b.length; j++) prev[j] = j;
    for (var i = 1; i <= a.length; i++) {
      var cur = [i];
      for (var k = 1; k <= b.length; k++) {
        cur[k] = Math.min(prev[k] + 1, cur[k - 1] + 1, prev[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  // 0..1, how alike two titles are.
  function titleSimilarity(a, b) {
    var x = normalizeForCompare(a), y = normalizeForCompare(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    var lev = 1 - levenshtein(x, y) / Math.max(x.length, y.length);
    var xs = x.split(' '), ys = y.split(' ');
    var common = xs.filter(function (w) { return ys.indexOf(w) >= 0; }).length;
    var jac = common / (xs.length + ys.length - common);
    // A short name that starts the full one: "SpongeBob" → "SpongeBob SquarePants".
    var shorter = xs.length <= ys.length ? xs : ys, longer = xs.length <= ys.length ? ys : xs;
    var prefix = shorter.join(' ').length >= 5 && shorter.every(function (w, i) { return longer[i] === w; }) ? 0.84 : 0;
    return Math.max(lev, jac * 0.95, prefix);
  }

  function yearScore(wanted, actual) {
    if (!wanted) return 0.6;
    if (!actual) return 0.4;
    var d = Math.abs(wanted - actual);
    return d === 0 ? 1 : d === 1 ? 0.75 : d <= 3 ? 0.3 : 0;
  }

  // How well known a show/movie is (TVmaze "weight" 0-100, else the popularity number).
  function fame(c) { return c.weight != null ? c.weight : (c.popularity || 0); }

  /**
   * Score a list of candidates [{ title, altTitle, year, popularity }] for a parsed file.
   * Returns the same items sorted, each with `score` 0..100, plus `ambiguous` on the array.
   */
  function rankCandidates(parsed, candidates) {
    var maxPop = candidates.reduce(function (m, c) { return Math.max(m, c.popularity || 0); }, 0) || 1;
    var ranked = candidates.map(function (c) {
      var sim = Math.max(titleSimilarity(parsed.title, c.title), titleSimilarity(parsed.title, c.altTitle || ''));
      var ys = yearScore(parsed.year, c.year);
      var pop = (c.popularity || 0) / maxPop;
      var score = parsed.year ? sim * 0.68 + ys * 0.27 + pop * 0.05 : sim * 0.82 + pop * 0.12 + 0.03;
      // "The Office US": the US show wins, the UK one drops back.
      if (parsed.country && c.country) score += c.country === parsed.country ? 0.06 : -0.2;
      return Object.assign({}, c, { score: Math.round(Math.max(0, Math.min(1, score)) * 100), _sim: sim });
    }).sort(function (a, b) { return b.score - a.score || (b.popularity || 0) - (a.popularity || 0); });
    var ambiguous = ranked.length > 1 && ranked[0].score - ranked[1].score < 6 && ranked[1].score >= 60;
    // Same title, different years (remakes) and the file doesn't say which.
    if (!parsed.year) {
      var twins = ranked.filter(function (c) { return c._sim >= 0.95 && (!parsed.country || c.country === parsed.country); });
      var years = {};
      twins.forEach(function (c) { years[c.year || '?'] = 1; });
      if (Object.keys(years).length > 1) {
        ambiguous = true;
        // TV only: if one show is far better known than every other show with that name,
        // that's the one (e.g. "Bonanza" 1959 vs an obscure namesake). Movies always ask.
        var tv = twins[0].type === 'episode';
        var byPop = twins.slice().sort(function (a, b) { return fame(b) - fame(a); });
        if (tv && fame(byPop[0]) >= 3 * Math.max(1, fame(byPop[1]))) {
          var fav = byPop[0];
          ranked.splice(ranked.indexOf(fav), 1);
          ranked.unshift(fav);
          fav.score = Math.max(fav.score, 80);
          ambiguous = false;
        }
      }
    } else if (ranked.length > 1 && ranked[0]._sim >= 0.95 && ranked[1]._sim >= 0.95 && ranked[0].year === ranked[1].year &&
               ranked[0].type === 'episode' && fame(ranked[0]) >= 3 * Math.max(1, fame(ranked[1]))) {
      ambiguous = false; // same name, same year, but one is far better known
    }
    ranked.ambiguous = ambiguous;
    return ranked;
  }

  // --- Episodes: two-part cartoons, DVD vs aired order ------------------------
  // Shows like SpongeBob list each 11-minute cartoon as its own episode, but most files hold a
  // whole half-hour (two or three cartoons), and DVDs number things differently again.
  // Shelf trusts episode TITLES first, and only then the numbers.

  // (The same few hundred titles are compared again for every file: each is worked out once.)
  var normSeen = new Map();
  function normEp(s) {
    var key = String(s || ''), had = normSeen.get(key);
    if (had !== undefined) return had;
    if (normSeen.size > 20000) normSeen.clear();
    had = normEpNow(key);
    normSeen.set(key, had);
    return had;
  }
  function normEpNow(s) {
    // (A hyphen inside a word joins it: "Pre-Hibernation" and "Prehibernation" are the same title;
    // "♥" reads as "heart", and backticks/curly quotes act as apostrophes.)
    return ' ' + String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ').replace(/♥/g, ' heart ').replace(/['’`]/g, '').replace(/([a-z0-9])-(?=[a-z0-9])/g, '$1').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  }

  function seasonEntries(list, season) {
    return (list || []).filter(function (e) { return e.season === season && e.number != null; })
      .sort(function (a, b) { return a.number - b.number; });
  }

  /** Which listed cartoons aired together as one half-hour: same air date, about 22 minutes. */
  function halfHourGroups(entries) {
    var groups = [], cur = [], mins = 0;
    entries.forEach(function (e) {
      var full = cur.length && (e.aired !== cur[0].aired || (mins >= 19) || (!e.runtime && cur.length >= 2));
      if (full) { groups.push(cur); cur = []; mins = 0; }
      cur.push(e); mins += e.runtime || 11;
    });
    if (cur.length) groups.push(cur);
    return groups;
  }
  function isSegmented(entries) {
    if (entries.length < 4) return false;
    var short = entries.filter(function (e) { return e.runtime && e.runtime <= 15; }).length;
    var groups = halfHourGroups(entries);
    return groups.length <= entries.length * 0.75 && (short >= entries.length * 0.5 || !entries.some(function (e) { return e.runtime; }));
  }

  /** Find the listed episode(s) whose titles appear in the file's title. */
  function matchByTitle(fileTitle, list, preferSeason) {
    var ft = normEp(fileTitle);
    var ftLen = ft.trim().length;
    if (ftLen < 3) return null;
    var hits = [], short = [];
    (list || []).forEach(function (e) {
      if (e.number == null) return;
      var n = normEp(e.name), nt = n.trim();
      if (nt.length < 3 || /^(episode|pilot|part|chapter) ?\d*$/.test(nt) && nt !== ft.trim()) return;
      var words = nt.split(' ').length;
      if (ft.indexOf(n) >= 0) (nt.length >= 5 || words >= 2 || nt === ft.trim() ? hits : short).push({ e: e, len: nt.length });
    });
    // A short one-word title ("Suds") counts beside a longer one it's listed next to: "Sleepy Time - Suds".
    short.forEach(function (h) { if (hits.some(function (o) { return o.e.season === h.e.season && Math.abs(o.e.number - h.e.number) === 1; })) hits.push(h); });
    if (!hits.length) {
      // One title with a typo or different punctuation: "Plankton" vs "Plankton!", "Sponge Bob" vs "SpongeBob"
      var best = null;
      (list || []).forEach(function (e) {
        if (e.number == null || !e.name) return;
        // (And with only the part after a colon, when that's long enough to tell: "Summer Belongs To You" is "Phineas and
        // Ferb: Summer Belongs to You!".)
        var ci = e.name.indexOf(': '), after = ci > 0 ? e.name.slice(ci + 2) : '';
        var sim = Math.max(titleSimilarity(fileTitle, e.name), squash(after).length >= 8 ? titleSimilarity(fileTitle, after) : 0);
        if (sim >= 0.86 && (!best || sim > best.sim || sim === best.sim && e.season === preferSeason)) best = { e: e, len: ftLen, sim: sim };
      });
      if (best) hits.push(best);
    }
    if (!hits.length) return null;
    // "Mermaid Man and Barnacle Boy" is inside "Mermaid Man and Barnacle Boy II": keep the longer one.
    hits = hits.filter(function (h) {
      var hn = normEp(h.e.name);
      return !hits.some(function (o) { return o !== h && o.len > h.len && normEp(o.e.name).indexOf(hn) >= 0; });
    });
    var seasons = {};
    hits.forEach(function (h) { seasons[h.e.season] = (seasons[h.e.season] || 0) + h.len; });
    var season = seasons[preferSeason] ? preferSeason : +Object.keys(seasons).sort(function (a, b) { return seasons[b] - seasons[a]; })[0];
    var inSeason = hits.filter(function (h) { return h.e.season === season; }).sort(function (a, b) { return a.e.number - b.e.number; });
    var covered = inSeason.reduce(function (t, h) { return t + h.len; }, 0);
    var coverage = Math.min(1, covered / ftLen);
    // A jump to another season needs a strong, specific match: a long one, or the whole title exactly, and no other episode
    // of the show with that title ("Ugh", S03E36 on TMDB, in a file a release named "S00E04 - Ugh").
    var whole = ft.trim(), exactOnly = inSeason.length === 1 && normEp(inSeason[0].e.name).trim() === whole &&
      (list || []).filter(function (e) { return e.number != null && normEp(e.name).trim() === whole; }).length === 1;
    if (season !== preferSeason && preferSeason != null && !(coverage >= 0.85 && covered >= 8) && !exactOnly) return null;
    if (coverage < 0.5) return null;
    var nums = inSeason.map(function (h) { return h.e.number; });
    var contiguous = nums.every(function (n, i) { return i === 0 || n === nums[i - 1] + 1; });
    return { season: season, entries: inSeason.map(function (h) { return h.e; }), contiguous: contiguous, coverage: coverage };
  }

  // What a title card shows, or what was said, matched to a show's episodes: js/cardmatch.js.
  var makeMatcher = typeof module !== 'undefined' && module.exports ? module.require('./cardmatch.js') : root.ShelfCardMatch;
  var cardMatch = makeMatcher({ titleSimilarity: titleSimilarity });
  var CLEAR_READ = cardMatch.CLEAR_READ, heardWords = cardMatch.heardWords, matchCardText = cardMatch.matchCardText,
    matchHeard = cardMatch.matchHeard, otherCardWords = cardMatch.otherCardWords, squash = cardMatch.squash;

  /**
   * Decide how files of one show+season are numbered: one number per cartoon ("segments"),
   * or one per half-hour ("halfhours", as on DVDs and streaming services).
   * files: parsed names of that season's files. Returns { mode, sure, segmented }.
   */
  function detectNumbering(files, list, season) {
    var entries = seasonEntries(list, season);
    if (!isSegmented(entries)) return { mode: 'segments', sure: true, segmented: false };
    var groups = halfHourGroups(entries);
    var half = 0, seg = 0, maxEp = 0;
    var eps = {};
    files.forEach(function (p) {
      if (p.numberFromTitle) return;
      if (p.episode) { maxEp = Math.max(maxEp, p.episodeEnd || p.episode); eps[p.episode] = 1; }
      if (!p.episodeTitle || !p.episode) return;
      var m = matchByTitle(p.episodeTitle, list, season);
      if (!m || m.season !== season) return;
      var first = m.entries[0];
      var last = m.entries[m.entries.length - 1];
      // "S01E04 Bubblestand" or "S01E04E05 Bubblestand - Ripped Pants": numbered by cartoon.
      if (first.number === p.episode && (p.episodeEnd ? last.number === p.episodeEnd : m.entries.length === 1)) seg++;
      else if (groups[p.episode - 1] && groups[p.episode - 1].indexOf(first) >= 0) half++;
      else if (m.entries.length > 1 && first.number !== p.episode) half++;
    });
    if (half > seg) return { mode: 'halfhours', sure: true, segmented: true };
    if (seg > half) return { mode: 'segments', sure: true, segmented: true };
    if (maxEp > groups.length) return { mode: 'segments', sure: true, segmented: true };
    var count = Object.keys(eps).length;
    if (count >= Math.max(3, groups.length * 0.6)) return { mode: 'halfhours', sure: true, segmented: true };
    return { mode: 'segments', sure: false, segmented: true };
  }

  // Verified episode start for part `part` (black→card→black sandwich, chapter start, or opening credits boundary).
  function boundarySpot(cards, part) {
    var starts = (cards || []).filter(function (c) { return c.part === part && c.t != null && !c.heard && !c.mark && c.boundary; })
      .sort(function (a, b) { return a.t - b.t; });
    return starts.length ? { t: starts[0].t, start: starts[0].start != null ? starts[0].start : starts[0].t } : null;
  }

  // Where a cartoon's title card is in part `part` of a video when its lettering couldn't be read: the start Shelf
  // saw (black → card → black, or its credits), else the first place it looked for the card. null if it never looked.
  function cardSpot(cards, part) {
    var bnd = boundarySpot(cards, part);
    if (bnd) return bnd.t;
    var here = (cards || []).filter(function (c) { return c.part === part && c.t != null && !c.heard && !c.mark && (c.texts || []).length; });
    return here.length ? Math.min.apply(null, here.map(function (c) { return c.t; })) : null;
  }

  // "S01E04" or "S01E04–E05"
  function codeOf(es) {
    var a = es[0], b = es[es.length - 1];
    return 'S' + pad2(a.season) + 'E' + pad2(a.number) + (b !== a && b.number !== a.number ? '–E' + pad2(b.number) : '');
  }

  function joinNames(entries) {
    var names = entries.map(function (e) { return e.name; }).filter(Boolean);
    // "Pilot (1)" + "Pilot (2)" → "Pilot"
    var bases = names.map(function (n) { return n.replace(/\s*\(\d+\)$|,?\s*\(?Part\s*(\d+|One|Two|Three|I+)\)?$/i, '').trim(); });
    if (names.length > 1 && bases.every(function (b) { return b && b === bases[0]; })) return bases[0];
    return names.join(' & ');
  }

  /**
   * Which listed episode(s) this file is. ctx: { mode: 'segments'|'halfhours', sure }; ctx.notTitle: the show's usual
   * words on screen, never a title (see matchCardText).
   * Returns { season, number, end, name, how: 'title'|'number'|'halfhour'|'date', sure, note } or null.
   */
  /** A result whose title cards (or what was heard) name none of the episodes the file's name points to. */
  function nameWasOff(r) { return !!(r && r.nameOff); }
  /* A season where a couple of files, by their title cards, hold other episodes than their names say: the names in it can't
     be trusted. A file Shelf looked inside without finding a card, and so knows only by its name, is asked about.
     (Titles in names and numbers in names apart: many releases have the right titles with numbers of their own.)
     files: [{ parsed, looked, r }] of one season → the results, the doubtful ones no longer sure. */
  function doubtNames(files, list) {
    var read = files.filter(function (f) { return f.r && (f.r.how === 'card' || f.r.how === 'heard') && f.r.entries && (f.r.sure || f.r.entries.some(function (e) { return e.card != null; })); });
    var titlesOff = read.filter(function (f) {
      var m = f.parsed.episodeTitle && matchByTitle(f.parsed.episodeTitle, list, f.parsed.season);
      return m && !m.entries.some(function (e) { return f.r.entries.some(function (x) { return x.season === e.season && x.number === e.number; }); });
    }).length, numbersOff = read.filter(function (f) { return nameWasOff(f.r); }).length;
    var off = function (n) { return n >= 2 && n >= read.length * 0.08; };
    return files.map(function (f) {
      var r = f.r, how = r && r.how;
      if (!r || !r.sure || !f.looked || !(how === 'title' ? off(titlesOff) : (how === 'number' || how === 'halfhour') && off(numbersOff))) return r;
      return Object.assign({}, r, { sure: false, note: 'Known only by its file name: no title card was found in it, and ' + (how === 'title' ? titlesOff : numbersOff) +
        ' other files of this season hold different episodes than their names say. Check it, or use Inspect… to find its title cards.' });
    });
  }
  function resolveEpisode(parsed, list, ctx) {
    var r = resolveFrom(parsed, list, ctx);
    // Nothing listed where the name points ("S05E23E24" read as two half-hours of a season with fewer), no title card
    // naming anything, and only one episode near that season as long as the video: that one, suggested (asked).
    var mins = ctx && ctx.file && ctx.file.minutes;
    if (!r && mins && parsed.season != null) {
      var alt = onlyAsLong(mins, list, parsed.season, []);
      if (alt) return { season: alt.season, number: alt.number, end: null, name: alt.name, how: 'length', sure: false, entries: [alt],
        note: 'This video is ' + Math.round(mins) + ' minutes long, the length of S' + pad2(alt.season) + 'E' + pad2(alt.number) + ' “' + alt.name + '” (' + alt.runtime +
          ' minutes), the only episode near this season that long. Its title card couldn’t be read: check it.' };
    }
    // Known only from a few words heard here and there, or weak/non-adjacent cards with not enough clear cards to
    // cover the video, and the clear episodes add up to far less than the video: a special as long as the video, the
    // only one near this season, is likelier (a 42-minute "Atlantis SquarePantis" where "Sing a song", "ice cream",
    // or a noisy zero-word match turned up). Suggested, and asked.
    if (r && !r.sure && mins && parsed.season != null && (r.how === 'heard' || (r.how === 'card' && r.needsSplit && !r.clear))) {
      var rEs = (r.entries || []).map(function (x) { return (list || []).filter(function (e) { return e.season === x.season && e.number === x.number; })[0]; }).filter(Boolean);
      var coverMins = r.how === 'heard'
        ? rEs.reduce(function (n, e) { return n + (e.runtime || 0); }, 0)
        : (r.entries || []).reduce(function (n, x) { return n + (x.clear && x.runtime ? (x.runtime % 15 === 0 ? x.runtime * 0.75 : x.runtime) : 0); }, 0);
      var alt2 = (r.how === 'heard' ? (coverMins && coverMins < mins * 0.6) : (coverMins < mins * 0.5)) ? onlyAsLong(mins, list, parsed.season, rEs) : null;
      if (alt2) return { season: alt2.season, number: alt2.number, end: null, name: alt2.name, how: 'length', sure: false, entries: [alt2],
        note: 'This video is ' + Math.round(mins) + ' minutes long, the length of S' + pad2(alt2.season) + 'E' + pad2(alt2.number) + ' “' + alt2.name + '” (' + alt2.runtime +
          ' minutes), the only episode near this season that long. What was ' + (r.how === 'heard' ? 'heard' : 'found') + ' in it fit ' + joinNames(rEs) + ' only loosely: check it.' };
    }
    return lengthDoubt(r, ctx || {}, list);
  }
  function slotMins(e) { return e.runtime % 15 === 0 ? e.runtime * 0.75 : e.runtime; } // (15, 30, 45… are TV slots, ads and all)
  function entryOf(r, list) {
    var es = (r && (r.entries || [r])) || [];
    return es.length === 1 ? (list || []).filter(function (e) { return e.season === es[0].season && e.number === es[0].number; })[0] || null : null;
  }
  // Do videos of these lengths, put together, make up episode e? (Each one clearly only a piece of it.)
  function piecesFill(minutes, e) {
    if (!e || !e.runtime || minutes.length < 2 || !minutes.every(function (m) { return m > 0 && slotMins(e) >= m * 1.6; })) return false;
    var sum = minutes.reduce(function (t, m) { return t + m; }, 0);
    return sum >= slotMins(e) * 0.8 && sum <= e.runtime * 1.1;
  }
  // Is file b numbered right after file a?
  function comesNext(a, b) {
    return a.season != null && a.season === b.season && a.episode != null && b.episode != null && b.episode === (a.episodeEnd || a.episode) + 1;
  }
  /**
   * A long special cut into two files has its title card in one of them only: SpongeBob's "Truth or Square" (52 minutes)
   * came as S06E23 (24 minutes: Patchy the Pirate's opening, no title card anywhere) and S06E24 (23 minutes, the card).
   * A file nothing was read in, numbered right next to the one that has the card, and just as long as what that one is
   * missing, is the other half. Suggested, and asked.
   * files: [{ parsed, minutes, looked (its title cards were looked for), r: its result }], one season's.
   * → an array as long as files: the new result where there is one, else null.
   */
  function findOtherHalves(files, list) {
    var out = files.map(function () { return null; });
    files.forEach(function (a, ai) {
      var ar = a.r, x = ar && (ar.how === 'card' || ar.how === 'manual') ? entryOf(ar, list) : null;
      if (!x || !a.minutes || (ar.how === 'card' && (ar.entries || [])[0].card == null)) return;
      if (files.some(function (o) { return o !== a && entryOf(o.r, list) === x; })) return; // another file is already part of it
      var fits = files.filter(function (b) {
        return b !== a && b.looked && b.minutes && !b.parsed.episodeTitle && (!b.r || (!b.r.sure && (b.r.how === 'number' || b.r.how === 'halfhour'))) &&
          (comesNext(a.parsed, b.parsed) || comesNext(b.parsed, a.parsed)) && piecesFill([a.minutes, b.minutes], x);
      });
      if (fits.length !== 1) return;
      var first = comesNext(fits[0].parsed, a.parsed);
      out[files.indexOf(fits[0])] = { season: x.season, number: x.number, end: null, name: x.name, how: 'half', sure: false,
        entries: [{ season: x.season, number: x.number, name: x.name, runtime: x.runtime, card: null }],
        note: 'No title card in this video, but the file right ' + (first ? 'after' : 'before') + ' it (S' + pad2(a.parsed.season) + 'E' + pad2(a.parsed.episode) + ') has the one for “' + x.name +
          '” and holds only ' + Math.round(a.minutes) + ' of its ' + x.runtime + ' minutes. This is most likely the ' + (first ? 'first' : 'second') + ' half. Check it.' };
    });
    return out;
  }
  // Files that are one episode in pieces: "pt1", "pt2" (how Plex plays them as one), '' for every other file. Only files
  // numbered one after another that together are as long as the episode; two copies of one are still two copies.
  function partsOf(files, list) {
    var out = files.map(function () { return ''; }), by = {};
    files.forEach(function (f, i) {
      var e = f.minutes && !f.split && f.parsed.episode != null ? entryOf(f.r, list) : null;
      if (e) (by[e.season + 'x' + e.number] = by[e.season + 'x' + e.number] || { e: e, at: [] }).at.push(i);
    });
    Object.keys(by).forEach(function (k) {
      var at = by[k].at.sort(function (a, b) { return files[a].parsed.episode - files[b].parsed.episode; });
      if (at.length < 2 || at.length > 9 || !piecesFill(at.map(function (i) { return files[i].minutes; }), by[k].e)) return;
      if (!at.every(function (i, n) { return !n || comesNext(files[at[n - 1]].parsed, files[i].parsed); })) return;
      at.forEach(function (i, n) { out[i] = 'pt' + (n + 1); });
    });
    return out;
  }
  // A video much longer than what it was matched to, with no title card to back the match, is worth a
  // look: a half-hour file holding "one 11-minute cartoon", or a 45-minute file holding one 22-minute
  // episode, more likely holds another episode too, or is a different one altogether. (Only when the
  // video's length is known, after Check Lengths or Read Title Cards, and the list gives every episode's length.)
  function lengthDoubt(r, ctx, list) {
    var mins = ctx.file && ctx.file.minutes, es = r && r.entries;
    if (!r || !r.sure || !mins || r.how === 'card' || r.how === 'heard' || !es || !es.length || es.some(function (e) { return !e.runtime; })) return r;
    var listed = es.reduce(function (t, e) { return t + e.runtime; }, 0);
    var loneCartoon = es.length === 1 && listed <= 15 && mins >= 20;
    if (!loneCartoon && !(mins >= listed * 1.5 && mins - listed >= 10)) return r;
    var what = 'S' + pad2(r.season) + 'E' + pad2(r.number) + (r.end ? '-E' + pad2(r.end) : '') + ' “' + r.name + '”';
    r.sure = false;
    r.note = 'This video is ' + Math.round(mins) + ' minutes long, but ' + what + ' ' + (es.length === 1 ? 'is' : 'are') + ' listed at ' +
      listed + ' minutes. It may hold another episode too, or be a different one.';
    // A special (Atlantis SquarePantis, 43 minutes) whose file is named like an ordinary pair of cartoons ("S05E23E24"):
    // when one episode of this season or the ones either side is as long as the video, and no other one is, it's most
    // likely that one. Suggested, for you to check (its title card couldn't be read).
    var alt = onlyAsLong(mins, list, r.season, es);
    if (alt) {
      return { season: alt.season, number: alt.number, end: null, name: alt.name, how: 'length', sure: false, entries: [alt],
        note: 'This video is ' + Math.round(mins) + ' minutes long, the length of S' + pad2(alt.season) + 'E' + pad2(alt.number) + ' “' + alt.name + '” (' + alt.runtime +
          ' minutes), the only episode near this season that long. The file’s name says ' + what + ' (' + listed + ' minutes). Its title card couldn’t be read: check it.' };
    }
    return r;
  }
  // An episode clearly longer than the show's usual one (at least 18 minutes, and 1.4 times the middle of the list's
  // lengths) that's as long as a video of mins minutes (give or take 10%).
  function isSpecialFitting(e, mins, list) {
    if (!e || !e.runtime || !mins) return false;
    var ls = (list || []).filter(function (x) { return x.runtime > 0 && x.season >= 1; }).map(function (x) { return x.runtime; }).sort(function (a, b) { return a - b; });
    var usual = ls.length ? ls[ls.length >> 1] : 0;
    return e.runtime >= Math.max(18, usual * 1.4) && Math.abs(e.runtime - mins) <= Math.max(2, e.runtime * 0.1);
  }
  // The one episode of season (or the seasons either side) as long as a video of mins minutes, give or take 8% (and
  // clearly longer than the episodes named), or null when none or several are.
  // An episode a video of mins minutes can't be (so its title isn't looked for on the video's cards): a short of a minute
  // or two (a promo, "SpongeGod") in a video of ten minutes or more ("SDONGEB08" is closer to "SpongeGod" than to "What Ever
  // Happened to SpongeBob?", the card it was), and an extra from season 0 not much more than half as long as the video,
  // unless the name says season 0 (Trenchbillies' banner, "Legends of Bikini Bottom", read as the 6-minute "Behind the
  // Scenes: Legends of Bikini Bottom" in an 11-minute video).
  function tooShortFor(e, mins, nameSeason) {
    if (!e || !e.runtime || !mins) return false;
    if (e.runtime <= 2 && mins >= 10) return true;
    return e.season === 0 && nameSeason !== 0 && e.runtime <= 8 && e.runtime < mins * 0.6;
  }
  function onlyAsLong(mins, list, season, named) {
    var longest = Math.max.apply(null, (named || []).map(function (e) { return e.runtime || 0; }).concat([0]));
    var fit = (list || []).filter(function (e) {
      return e.number != null && e.season >= 1 && Math.abs(e.season - season) <= 1 && e.runtime && e.runtime >= Math.max(18, longest * 1.4) &&
        Math.abs(e.runtime - mins) <= Math.max(2, e.runtime * 0.08) && (named || []).indexOf(e) < 0;
    });
    return fit.length === 1 ? fit[0] : null;
  }
  function resolveFrom(parsed, list, ctx) {
    ctx = Object.assign({}, ctx || {});
    var cardAt = {}; // "1x6" → seconds into the video where that cartoon's title card shows
    var cardUnplaced = {}; // "1x6" → true when heard in a later part without a verified visual/boundary start
    var cardOff = false; // the title cards read name none of the episodes the file's name points to
    var pieceEntry = null; // the special this video is a piece of, by its title card read clearly at the start (see pieceOf)
    var titled = null; // the episode(s) the name's title is (set when title cards are judged)
    var season = parsed.season != null ? parsed.season : 1;
    var file = ctx.file || {};
    // The episode the name's title is, by matchByTitle; but when that's one episode the video is far too long for, and the
    // list has one longer-titled version of it that's as long as the video, that one: "Phineas and Ferb Musical Cliptastic
    // Countdown" in a 33-minute video is "...Hosted by Kelly Osbourne" (33 minutes), not season 2's 22-minute one.
    var byTitle = function (title) {
      var m = matchByTitle(title, list, season), e = m && m.entries.length === 1 ? m.entries[0] : null;
      if (!e || !file.minutes || !e.runtime || Math.abs(e.runtime - file.minutes) <= Math.max(3, e.runtime * 0.2)) return m;
      var n = normEp(e.name).trim();
      var longer = (list || []).filter(function (x) { return x !== e && x.number != null && normEp(x.name).indexOf(n) >= 0 && isSpecialFitting(x, file.minutes, list); });
      return longer.length === 1 ? { season: longer[0].season, entries: [longer[0]], contiguous: true, coverage: m.coverage } : m;
    };
    // The video's own length settles "one cartoon or a half-hour" for this file — unless this season is already
    // numbered by episode and this single episode number itself is a full-length special fitting the video's length
    // ("S03E05 Phineas' Birthday Clip-O-Rama!", 22 min, listed at 30 min in a segment-numbered season).
    var hour = false;
    if (ctx.segmented && file.minutes) {
      var segEp = ctx.mode === 'segments' && ctx.sure && parsed.episode && !parsed.episodeEnd && !parsed.numberFromTitle
        ? seasonEntries(list, season).filter(function (e) { return e.number === parsed.episode; })[0] : null;
      var segMins = segEp && segEp.runtime ? (segEp.runtime % 15 === 0 ? segEp.runtime * 0.75 : segEp.runtime) : 0;
      var segFits = !!(segEp && segEp.runtime >= 18 && (Math.abs(segEp.runtime - file.minutes) <= Math.max(2, segEp.runtime * 0.1) || Math.abs(segMins - file.minutes) <= Math.max(2, segMins * 0.15)));
      if (!segFits) {
        ctx.mode = file.minutes <= 15 ? 'segments' : 'halfhours';
        hour = file.minutes > 36;
        ctx.sure = true;
      }
    }
    // ...but a name that plainly counts cartoons says how this one is numbered: a run like "S01E04E05" in a video
    // too short for two half-hours, or "S01E04 Bubblestand" when E04 is Bubblestand and the 4th half-hour isn't.
    if (ctx.segmented && ctx.mode === 'halfhours' && parsed.episode && !parsed.numberFromTitle) {
      var byCartoon = parsed.episodeEnd > parsed.episode && !hour;
      if (!byCartoon && parsed.episodeTitle) {
        var named = matchByTitle(parsed.episodeTitle, list, season), hh = halfHourGroups(seasonEntries(list, season))[parsed.episode - 1];
        byCartoon = !!(named && named.season === season && named.entries[0].number === parsed.episode && !(hh && hh.indexOf(named.entries[0]) >= 0));
      }
      if (byCartoon) { ctx.mode = 'segments'; ctx.sure = true; }
    }
    // "Show.S07 (3).mkv": the name gives the season and no episode.
    var noNumber = parsed.episode == null && !parsed.airdate;
    var said = parsed.airdate ? parsed.airdate : noNumber ? 'season ' + season : 'S' + pad2(season) + 'E' + pad2(parsed.episode || 1) + (parsed.episodeEnd ? '-E' + pad2(parsed.episodeEnd) : '');
    function out(entries, how, sure, note) {
      var first = entries[0], last = entries[entries.length - 1];
      var r = { season: first.season, number: first.number, end: last.number > first.number ? last.number : null, name: joinNames(entries), how: how, sure: sure, note: note || '',
        // The cartoons in this file, in order (used to offer splitting it into one file each).
        entries: entries.map(function (e) {
          var ek = e.season + 'x' + e.number;
          var o = { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: cardAt[ek] != null ? cardAt[ek] : null };
          if (cardUnplaced[ek]) o.unplaced = true;
          return o;
        }) };
      if (how === 'card' || how === 'heard') r.nameOff = cardOff;
      var now = 'S' + pad2(r.season) + 'E' + pad2(r.number) + (r.end ? '-E' + pad2(r.end) : '');
      // A title card from another season than the name says (one the list has): a misnamed file is usually off by a
      // few episodes, not seasons, so that's likelier text on screen ("THE SAN FRANCISCO" in a 2003 Mythbusters).
      // A question, then, not an answer.
      // ...except a special, clearly longer than the show's usual episode and as long as the video, from the season next to
      // it: "Pest of the West" (24 minutes, S06E08 on TMDB) in a file named "S05E31E32". Release groups number specials
      // their own way, and a misread card is very unlikely to also be the one episode that fits the video's length.
      var fillsIt = how === 'card' && entries.length === 1 && Math.abs(r.season - season) <= 1 && isSpecialFitting(first, file.minutes, list);
      // ...nor when the name's title says the same episode as the card ("S00E06 - Have You Seen This Snail", S04E13).
      if (titled && titled.entries && entries.every(function (e) { return titled.entries.indexOf(e) >= 0; })) fillsIt = true;
      // ...nor for a piece of a special from the season next to it, its card read clearly at the start (S06E24: "TRUTH SQULRE"
      // at 0:47 in 23 minutes of the 52-minute "Truth or Square", S07E09). Release groups cut specials up and number the
      // pieces their own way; a clear card of an episode that long can't be another episode's.
      if (how === 'card' && pieceEntry && entries.length === 1 && first === pieceEntry && Math.abs(r.season - season) <= 1) fillsIt = true;
      if ((how === 'card' || how === 'heard') && r.sure && !noNumber && !parsed.airdate && r.season !== season && !fillsIt &&
        (list || []).some(function (e) { return e.season === season && e.number != null; })) {
        r.sure = false;
        r.note = (how === 'heard' ? 'What’s said at the start fits ' + now + ' (' + r.name + ')' : 'A title card reads as ' + now + ' (' + r.name + ')') +
          ', but the file’s name says ' + said + '. Check which it is.';
      }
      if (!r.note && now !== said && how !== 'date') r.note = 'The file said ' + said + '; it is really ' + now + (how === 'title' ? ' (matched by episode title)' : how === 'card' ? ' (read from its title cards)' : how === 'heard' ? ' (heard at the start of the video)' : how === 'halfhour' ? ' (' + (hour ? 'an hour' : 'a half-hour') + ' holding ' + entries.length + ' cartoons)' : '') + '.';
      return r;
    }
    if (parsed.airdate) {
      var onDay = (list || []).filter(function (e) { return e.aired === parsed.airdate && e.number != null; });
      if (onDay.length) {
        var t = parsed.episodeTitle && matchByTitle(parsed.episodeTitle, onDay, onDay[0].season);
        return out(t ? t.entries : [onDay[0]], 'date', true);
      }
      return null;
    }
    // Counted from the show's first episode ("One Piece - 1085"): the Nth episode of the regular seasons.
    if (parsed.absolute && parsed.season == null) {
      var ordered = (list || []).filter(function (e) { return e.season >= 1 && e.number != null; })
        .sort(function (a, b) { return a.season - b.season || a.number - b.number; });
      var nth = ordered[parsed.absolute - 1];
      if (!nth) return null;
      var abs = out([nth], 'absolute', true);
      abs.note = nth.season === 1 && nth.number === parsed.absolute ? '' : 'Episode ' + parsed.absolute + ', counted from the start of the show.';
      return abs;
    }
    var seasonList = seasonEntries(list, season);
    var groupsAll = halfHourGroups(seasonList);
    // Where the file's number points (used to judge title cards): its cartoon or half-hour.
    function expected() {
      if (noNumber) return [];
      var n0 = parsed.episode || 1, n1 = parsed.episodeEnd && parsed.episodeEnd > n0 ? parsed.episodeEnd : n0;
      if (ctx.mode === 'halfhours') return [].concat(groupsAll[n0 - 1] || [], hour ? groupsAll[n0] || [] : []);
      return seasonList.filter(function (e) { return e.number >= n0 && e.number <= n1; });
    }
    // 0. Title cards read from the video beat everything else.
    if (file.cards && file.cards.length) {
      var exp = expected();
      var pool = (list || []).filter(function (e) { return e.number != null; });
      // An episode recognised by listening (desktop/listen.js): its place in the list, "season x number".
      // The name's season, when it gives one (see matchCardText).
      // (...and the season of the episode the name's title is, when it gives one that's listed: "S00E01 - Christmas Who" is
      // S02E09.)
      titled = parsed.episodeTitle ? byTitle(parsed.episodeTitle) : null;
      var titledSeasons = titled && titled.entries ? titled.entries.map(function (e) { return e.season; }) : [];
      // Season 0 (Specials) often holds real-season specials on disk ("S00E04 - Ugh", "S00E05 - Party Pooper Pants"):
      // don't constrain matching to Season 0/1 DVD extras and penalize real Seasons 2-15.
      var inSeason = parsed.season != null && parsed.season > 0 ? pool.filter(function (e) { return Math.abs(e.season - parsed.season) <= 1 || titledSeasons.indexOf(e.season) >= 0; }) : null;
      // Episodes this video can't be aren't looked for on its cards at all (see tooShortFor).
      var noShort = function (e) { return !tooShortFor(e, file.minutes, parsed.season); };
      var cardPool = pool.filter(noShort), cardIn = inSeason && inSeason.filter(noShort);
      // (Only from the name's season or the ones either side, as for title cards: what the theme song "sounds like"
      // in season 5 is never this file.)
      var heardEntry = function (c) { var k = String(c.heard.key || '').split('x'); return (inSeason || pool).filter(function (e) { return e.season === +k[0] && e.number === +k[1]; })[0] || null; };
      var best = {};
      // Title cards you marked yourself each count on their own, and a reading near one (within two
      // minutes: two cartoons' cards are ~11 minutes apart) gives way to it.
      var marks = file.cards.filter(function (c) { return c.mark; });
      var cardsIn = file.cards.filter(function (c) { return c.mark || !marks.some(function (m) { return c.t != null && Math.abs(c.t - m.t) < 120; }); });
      // A weaker reading is enough for an episode near where this file points: its number read either way
      // (the cartoon, or the half-hour), and the cartoons next to a card read clearly or marked in the same
      // video. (Reading the video allowed the same, so a card it stopped at is never thrown away here.)
      var anchors = exp.concat(noNumber ? [] : seasonList.filter(function (e) { return e.number === (parsed.episode || 1); }));
      cardsIn.forEach(function (c) {
        var a0 = c.mark ? c.mark : c.heard ? heardEntry(c) : (matchCardText(c.texts, cardPool, null, ctx.show || parsed.title, cardIn, ctx.notTitle) || {}).entry;
        if (a0) anchors.push(a0);
      });
      var near = seasonList.filter(function (e) { return anchors.some(function (x) { return x.season === e.season && Math.abs(x.number - e.number) <= 6; }); });
      // ...and those around the episode the name's title is, in its own season ("S00E01 - Christmas Who": S02E09's).
      if (titled && titled.entries) near = near.concat(pool.filter(function (e) { return near.indexOf(e) < 0 && titled.entries.some(function (x) { return x.season === e.season && Math.abs(x.number - e.number) <= 6; }); }));
      cardsIn.forEach(function (c, ci) {
        // A title card you marked yourself: no reading needed, and it beats anything Shelf read.
        var mm = c.mark ? pool.filter(function (e) { return e.season === c.mark.season && e.number === c.mark.number; }).map(function (e) { return { entry: e, score: 2 }; })[0] || null
          : c.heard ? (heardEntry(c) ? { entry: heardEntry(c), score: 1.5, heard: true, hs: c.heard.score || 0, hm: c.heard.margin || 0, ht: !!c.heard.titled, alts: c.heard.alts || [] } : null)
            : matchCardText(c.texts, cardPool, near, ctx.show || parsed.title, cardIn, ctx.notTitle);
        // A short of a minute or two (a promo, "SpongeGod") is never what a long video holds: a reading of it is something else.
        if (mm && !c.mark && tooShortFor(mm.entry, file.minutes, parsed.season)) mm = null;
        var slot = c.mark ? 'm' + ci : c.part;
        // (A title card read beats anything heard in the same part, and the other way round never: SpongeBob's theme song,
        // heard as "20,000 Patties Under the Sea", beat "The Krusty Sponge" read letter for letter.)
        var was = best[slot];
        if (mm && (!was || (was.heard && !mm.heard) || (!!was.heard === !!mm.heard && mm.score > was.score))) best[slot] = Object.assign({ t: c.t }, mm);
      });
      // Listening is the weakest clue. When the file's name and a title card read (or marked) agree, a hearing of
      // anything else is dropped: "Bubblestand - Ripped Pants" with the Ripped Pants card read is never split
      // because the theme song sounded like another episode.
      var namedAll = parsed.episodeTitle ? byTitle(parsed.episodeTitle) : null;
      var nameSays = exp.concat(namedAll && namedAll.contiguous && namedAll.season === season ? namedAll.entries : []);
      var says = function (e) { return nameSays.indexOf(e) >= 0; };
      if (Object.keys(best).some(function (k) { return !best[k].heard && says(best[k].entry); })) {
        Object.keys(best).forEach(function (k) { if (best[k].heard && !says(best[k].entry)) delete best[k]; });
        // And when the name gives titles that fit its own numbers ("S01E30E31 Sleepy Time - Suds"), a rough reading of
        // another episode doesn't overrule it either ("SUS / STS / SUAS" on the bubbly Suds card read as "Scaredy
        // Pants", credits read as "The String"). A clear reading, or a card you marked, still does.
        var lastNo = parsed.episodeEnd || parsed.episode;
        var nameFits = !!(namedAll && namedAll.season === season && namedAll.entries.length && parsed.episode != null &&
          namedAll.entries.every(function (e) { return e.number >= parsed.episode && e.number <= lastNo; }));
        // ...nor when it names two or more episodes in a row, one of them confirmed by its card, whatever its numbers (a
        // release numbering its own way: "S07E25E26 Back to the Past - The Bad Guy Club for Villains" is S07E16-E17, and
        // a smudge inside Back to the Past was "read" as "Gary in Love").
        if (namedAll && namedAll.contiguous && namedAll.entries.length >= 2) nameFits = true;
        // (Nor does one from another season: a garbled credits frame "read" as season 11's "The String".)
        if (nameFits) Object.keys(best).forEach(function (k) { var b = best[k]; if (!b.heard && (b.score < CLEAR_READ || b.entry.season !== season) && !says(b.entry)) delete best[k]; });
      }
      // The name's title is a special as long as the video ("S00E04 - Ugh", 24 minutes): it has one title card, so only a
      // clear reading of another episode that could fill the video too (a misnamed special) overrules the name. Not a rough
      // reading (Ugh's stone lettering can't be read; two jumbles were 0.79 like "You Wish" and 0.6 like "Krabby Land"), not
      // something heard, and not the card of an ordinary episode, however clear: specials show those as clips and flashbacks
      // (Phineas' Birthday Clip-o-Rama shows "Tri-Stone Area"'s, Phineas and Ferb: Star Wars "Gi-Ants"', Last Day of
      // Summer "Primal Perry"'s).
      var namedSpecial = namedAll && namedAll.entries && namedAll.entries.length === 1 && isSpecialFitting(namedAll.entries[0], file.minutes, list) ? namedAll.entries[0] : null;
      if (namedSpecial) Object.keys(best).forEach(function (k) {
        var b = best[k];
        if (b.entry !== namedSpecial && !/^m/.test(k) && (b.heard || b.score < CLEAR_READ || !isSpecialFitting(b.entry, file.minutes, list))) delete best[k];
      });
      // A card read clearly for an episode far longer than the video (S06E24, 23 minutes, "Truth or Square", 52): the video
      // is a piece of that special, cut in two, and nothing else is in it. What was heard later on ("20,000 Patties Under
      // the Sea") or read roughly is the special's own story.
      var mOf = function (e) { return e.runtime % 15 === 0 ? e.runtime * 0.75 : e.runtime; };
      var pieceOf = file.minutes ? Object.keys(best).map(function (k) { return best[k]; }).filter(function (b) {
        return !b.heard && b.score >= CLEAR_READ && b.entry.runtime && mOf(b.entry) >= file.minutes * 1.6;
      })[0] : null;
      if (pieceOf) Object.keys(best).forEach(function (k) { if (!/^m/.test(k) && best[k].entry !== pieceOf.entry) delete best[k]; });
      if (pieceOf && pieceOf.t != null && pieceOf.t < 300 && pieceOf.entry.runtime >= 18) pieceEntry = pieceOf.entry;
      // A card in the first few minutes is the first cartoon's, whichever part of the search found it: a special's comes
      // after a long opening (Party Pooper Pants' at 2:56, after Patchy the Pirate), found by a later look.
      if (best[0] == null) {
        var early = Object.keys(best).filter(function (k) { return !/^m/.test(k) && best[k].t != null && (best[k].t < Math.min(300, (file.minutes || 22) * 60 * 0.25) || best[k].entry === namedSpecial); })
          .sort(function (a, b) { return best[a].t - best[b].t; })[0];
        if (early != null) { best[0] = best[early]; delete best[early]; }
      }
      // Known only by listening, in a later cartoon: use the verified boundary start (black→card→black, chapter, or
      // opening credits) when Shelf found one; otherwise mark unplaced so splitting searches for the real gap instead of
      // cutting before a random frame where OCR looked.
      Object.keys(best).forEach(function (k) {
        var b = best[k];
        if (b.heard && +k >= 1) {
          var bnd = boundarySpot(file.cards, +k);
          if (bnd) { b.heardT = b.t; b.t = bnd.t; }
          else {
            var spot = cardSpot(file.cards, +k);
            if (spot != null) { b.heardT = b.t; b.t = spot; }
            cardUnplaced[b.entry.season + 'x' + b.entry.number] = true;
          }
        }
      });
      // Two un-marked episode detections physically too close together (e.g. a weak 0.60 noise match 84 s after an
      // 11-minute episode's clear title card) cannot both be separate episodes: drop the weaker phantom collision.
      var bKeys = Object.keys(best).filter(function (k) { return !/^m/.test(k) && best[k].t != null; })
        .sort(function (a, b) { return best[a].t - best[b].t; });
      var rankBest = function (b) { return (!b.heard ? 10 : 0) + (b.score >= CLEAR_READ ? 4 : 0) + Math.min(3, b.words || 0) + (b.score || 0); };
      for (var bi = 0; bi < bKeys.length; bi++) {
        var ka = bKeys[bi], ba = best[ka];
        if (!ba) continue;
        var aMin = ba.entry && ba.entry.runtime > 0 ? mOf(ba.entry) : 10;
        if (ba.entry && ba.entry.runtime > 0 && ba.entry.runtime <= 3) continue; // allow 2-3 min micro-shorts
        var minGap = Math.min(180, aMin * 60 * 0.45);
        for (var bj = bi + 1; bj < bKeys.length; bj++) {
          var kb = bKeys[bj], bb = best[kb];
          if (!bb) continue;
          if (bb.t - ba.t >= minGap) break;
          var aClear = !ba.heard && ba.score >= CLEAR_READ, bClear = !bb.heard && bb.score >= CLEAR_READ;
          if (aClear && bClear) continue;
          if (rankBest(ba) >= rankBest(bb)) { delete best[kb]; }
          else { delete best[ka]; break; }
        }
      }
      Object.keys(best).forEach(function (k) { if (best[k].t != null) cardAt[best[k].entry.season + 'x' + best[k].entry.number] = best[k].t; });
      var found = Object.keys(best).sort(function (a, b) { return a - b; }).map(function (k) { return best[k].entry; })
        .filter(function (e, i, arr) { return arr.indexOf(e) === i; })
        .sort(function (a, b) { return a.season - b.season || a.number - b.number; });
      cardOff = !!(exp.length && found.length && !found.some(function (e) { return exp.indexOf(e) >= 0; }));
      // Known only from what was heard (no title card read): said so, as "heard".
      var cardHow = Object.keys(best).length && Object.keys(best).every(function (k) { return best[k].heard; }) ? 'heard' : 'card';
      // The file's name already gives an episode title, and the video says another episode: never overruled
      // quietly. Clear evidence (a card, or words that fit far better than anything else) → asked, with both;
      // a weak hearing ("flute" heard as "flu") → the title in the name stands.
      var namedM = parsed.episodeTitle && !marks.length && found.length === 1 ? byTitle(parsed.episodeTitle) : null;
      var namedE = namedM && namedM.entries && namedM.entries.length === 1 ? namedM.entries[0] : null;
      // The name gives one cartoon and the card the other one it aired with, in a video long enough for both
      // ("S01E04 Bubblestand", card "Ripped Pants"): the half-hour, not a disagreement.
      // (The card and the name agreeing on the same episode is no second one: "Party Pooper Pants" was listed twice.)
      if (namedE && namedE === found[0]) namedE = null;
      if (namedE && (file.parts || 1) > 1 && halfHourGroups(seasonEntries(list, found[0].season)).some(function (gg) { return gg.indexOf(namedE) >= 0 && gg.indexOf(found[0]) >= 0; })) {
        found = found.concat([namedE]).sort(function (x, y) { return x.number - y.number; });
        namedE = null;
      }
      if (namedE && !(namedE.season === found[0].season && namedE.number === found[0].number)) {
        var b0 = best[Object.keys(best)[0]];
        // What was heard fits the episode the name gives nearly as well (at least half as well: the runner-up, say):
        // listening only narrowed it down, and the name settles it.
        var namedAlt = (b0.alts || []).filter(function (a) { return a.key === namedE.season + 'x' + namedE.number; })[0];
        // Clear enough to ask: words that fit far better than anything else, far ahead of the rest, or that episode's own
        // title said (a release that swapped its names: "S01E07 - Treasure Island" held Three Little Piggies, "We came to
        // visit the three little piggies"; "S01E04 - Hic-Boom-Ohhh" held Treasure Island, "A pirate parrot!").
        var heardClear = b0.hm >= 2 && b0.hs >= 10 || b0.hm >= 3 && b0.hs >= 8 || b0.ht && b0.hs >= 6 && b0.hm >= 1.3;
        if (cardHow === 'heard' && (!heardClear || (namedAlt && namedAlt.score >= b0.hs * 0.5))) found = [];
        else return out(found, cardHow, false, 'The file’s name says “' + namedE.name + '”, but ' + (cardHow === 'heard' ? 'what’s said at the start fits ' : 'its title card reads ') +
          'S' + pad2(found[0].season) + 'E' + pad2(found[0].number) + ' “' + found[0].name + '”. Check which it is.');
      }
      if (found.length) {
        var parts = file.parts || found.length;
        var cnums = found.map(function (e) { return e.number; });
        var together = found.every(function (e) { return e.season === found[0].season; }) && cnums.every(function (x, i) { return i === 0 || x === cnums[i - 1] + 1; });
        // The half-hour these cartoons originally aired in, if they all belong to one.
        var g = halfHourGroups(seasonEntries(list, found[0].season)).filter(function (gg) { return found.every(function (e) { return gg.indexOf(e) >= 0; }); })[0];
        // One title card at the start, and none further in although Shelf looked there: one long
        // episode (a special like "SpongeBob's Last Stand"), not a half-hour with a second cartoon.
        var onlyFirst = found.length === 1 && Object.keys(best).join() === '0' && file.parts > 1 &&
          // ...and the file's name doesn't say there are two ("S03E01aE01b", "S01E01-E02")...
          !parsed.halves && !parsed.episodeEnd &&
          // ...unless Shelf saw another cartoon start further in (a card between two black fades,
          // or its opening credits).
          !cardsIn.some(function (c) { return c.part >= 1 && c.boundary; });
        // How long the video is next to how long that episode runs says best whether it's alone in there (a list's
        // 15 or 30 minutes is the TV slot: about three quarters of it is the episode, as in scan.js runSecs).
        var epMins = found.length === 1 && found[0].runtime ? (found[0].runtime % 15 === 0 ? found[0].runtime * 0.75 : found[0].runtime) : 0;
        var ratio = epMins && file.minutes ? file.minutes / epMins : 0;
        // Long enough for another episode whose card wasn't read: the one that aired with it, else the next one (asked).
        var roomForMore = function () {
          if (!(ratio >= 1.6) || parsed.halves || parsed.episodeEnd) return null;
          // (Not one whose title card another video in the folder read: ctx.held, "season x number". SpongeBob's sixth-season
          // DVD pairs Gullible Pants with Overbooked; the two between them were read in other videos.)
          var held = ctx.held || {}, isHeld = function (e) { return !!held[e.season + 'x' + e.number]; };
          var mate = g && g.length > 1 && !g.some(isHeld) ? g : null;
          var sl = seasonEntries(list, found[0].season).filter(function (e) { return e.number != null; }).sort(function (x, y) { return x.number - y.number; });
          var nxt = sl.filter(function (e) { return e.number > found[0].number && !isHeld(e); })[0];
          var guess = mate || (nxt ? [found[0], nxt] : null);
          var many = Math.max(2, Math.round(ratio));
          return guess ? out(guess, cardHow, false, 'Shelf read one title card (' + found[0].name + '), but the video is long enough for ' + many + ' episodes. The other one is likely ' +
            joinNames(guess.filter(function (e) { return e !== found[0]; })) + ' (' + (mate ? 'it aired with it' : nxt.number > found[0].number + 1 ? 'the next in the list that no other video here holds' : 'the next in the list') + '). Check it, or use Inspect… to change it.') : null;
        };
        if (onlyFirst) {
          if (ratio && ratio <= 1.4) return out(found, cardHow, true);
          var more1 = roomForMore();
          if (more1) return more1;
          var long1 = found[0].runtime && found[0].runtime >= 18;
          return out(found, cardHow, !!long1, long1 ? '' : 'Shelf read one title card (' + found[0].name + ') and no second one further in, so this looks like one long episode. If it does hold a second cartoon, use Inspect… to add it.');
        }
        // Only a later cartoon's card was read, and nothing listed aired with it: something comes before it in the
        // file (a first cartoon whose card couldn't be read), so it can't be the whole file.
        if (found.length === 1 && best[0] == null && !marks.length && (file.parts || 1) > 1 && !(g && g.length > 1)) {
          return out(found, cardHow, false, 'Shelf read the title card of a later cartoon (' + found[0].name + ') but not the first one. Use Inspect… to add it, or pick it in the file’s details.');
        }
        var heldMap = ctx.held || {};
        if (g && g.length > found.length && (ctx.mode === 'halfhours' || parts > 1 || !together) &&
          !g.some(function (e) { return found.indexOf(e) < 0 && !!heldMap[e.season + 'x' + e.number]; })) {
          // Only trust that guess if the file's own number points at the same half-hour.
          // (Not when this season's names are known to be numbered another way: see ctx.namesOff.)
          var agrees = exp.length && !ctx.namesOff && exp.every(function (e) { return g.indexOf(e) >= 0; }) ||
            // ...or the titles in its name are that half-hour, whatever its number ("S07E25E26 Back to the Past - The Bad
            // Guy Club for Villains", Back to the Past's card read: S07E16-E17).
            !!(namedAll && namedAll.contiguous && namedAll.entries.length === g.length && g.every(function (e) { return namedAll.entries.indexOf(e) >= 0; }));
          var cardSays = (cardHow === 'heard' ? 'Heard “' : 'Title card: “') + joinNames(found) + '”';
          return out(g, cardHow, !!agrees, agrees ? '' : noNumber || ctx.namesOff ? cardSays + '. The rest is what aired with it' + (ctx.namesOff ? ' (this season’s file names are numbered differently from the list, so they can’t settle it). Check it.' : '.')
            : cardSays + ', but the file’s name points to ' + codeOf(exp.length ? exp : g) + '.');
        }
        // One cartoon's card, and the video twice its length (S06E01: "House Fancy" read, "Krabby Road" not, a scene change
        // further in taken for another cartoon starting): never one sure episode.
        if (found.length === 1 && !parsed.halves && !parsed.episodeEnd) { var more2 = roomForMore(); if (more2) return more2; }
        // Even when the file's name already says it holds two cartoons (S03E25-E26), reading only one 11-minute card in a
        // 22-minute video must ask (so Deep Scan or the user can supply the missing cartoon) rather than drop half the file.
        if (found.length === 1 && ratio >= 1.6 && (parsed.halves || parsed.episodeEnd)) {
          return out(found, cardHow, false, 'Shelf read only one title card (' + found[0].name + '), but the video is long enough for ' + Math.max(2, Math.round(ratio)) + ' episodes. Use Inspect… to add the other one.');
        }
        if (together) {
          // Two (or more) adjacent cards read, but the video is far longer than those episodes (e.g. a 68-minute
          // compilation where only two 11-minute cards were read): never sure. Matches roomForMore's 1.6x threshold
          // so a 50-minute episode listed as a 45-minute slot (34 min adjusted, 1.48x) stays sure.
          var listedMins = file.minutes && found.every(function (e) { return e.runtime > 0; })
            ? found.reduce(function (s, e) { return s + (e.runtime % 15 === 0 ? e.runtime * 0.75 : e.runtime); }, 0) : 0;
          if (listedMins && file.minutes >= listedMins * 1.6 && file.minutes - listedMins >= 10) {
            return out(found, cardHow, false, 'This video is ' + Math.round(file.minutes) + ' minutes long, but the ' +
              (cardHow === 'heard' ? 'episodes heard' : 'title cards Shelf read') + ' (' + Math.round(listedMins) +
              ' minutes) cover only part of it. Check it, or use Inspect… to find the rest.');
          }
          return out(found, cardHow, true);
        }
        var apart = out([found[0]], cardHow, false, 'The title cards show episodes that aren’t next to each other (' + found.map(function (e) { return 'S' + pad2(e.season) + 'E' + pad2(e.number) + ' ' + e.name; }).join(', ') + '). Plex can only name a file as a run of episodes in a row, so split it into one file per cartoon below.');
        // Each one's card read clearly (not just heard; nearly letter for letter, or two of its words read and well ahead of
        // any other title): splitting the file settles it, nothing to ask.
        var clearOf = {};
        Object.keys(best).forEach(function (k) { var b = best[k]; if (!b.heard && (b.score >= CLEAR_READ || b.score >= 0.7 && b.lead >= 0.2 && b.words >= 2)) clearOf[b.entry.season + 'x' + b.entry.number] = true; });
        // In the order they play in the video.
        apart.entries = found.slice().sort(function (a, b) { return (cardAt[a.season + 'x' + a.number] || 0) - (cardAt[b.season + 'x' + b.number] || 0); })
          .map(function (e) {
            var ek = e.season + 'x' + e.number;
            var o = { season: e.season, number: e.number, name: e.name, runtime: e.runtime || null, card: cardAt[ek], clear: !!clearOf[ek] };
            if (cardUnplaced[ek]) o.unplaced = true;
            return o;
          });
        // ...all of them in the season the file's name gives (or next to it).
        apart.clear = apart.entries.every(function (e) { return e.clear && (season == null || Math.abs(e.season - season) <= 1); }) &&
          // ...and they fill the video: three Legends of Bikini Bottom cartoons read (34 minutes) in a 68-minute video of
          // six is half of it, not settled. (A list without lengths can't tell.)
          !(file.minutes && apart.entries.every(function (e) { return e.runtime > 0; }) &&
            apart.entries.reduce(function (s, e) { return s + (e.runtime % 15 === 0 ? e.runtime * 0.75 : e.runtime); }, 0) < file.minutes * 0.7);
        apart.needsSplit = true;
        return apart;
      }
    }
    // 1. Titles beat numbers.
    if (parsed.episodeTitle) {
      var m = byTitle(parsed.episodeTitle);
      if (m && m.contiguous && ctx.mode === 'halfhours' && m.season === season && !parsed.numberFromTitle) {
        // Files here are half-hours: a title naming one cartoon means the whole half-hour it's in.
        var hg = halfHourGroups(seasonEntries(list, season)).filter(function (g) { return g.indexOf(m.entries[0]) >= 0; })[0];
        if (hg && m.entries.every(function (e) { return hg.indexOf(e) >= 0; })) return out(hg, 'title', true);
      }
      if (m && m.contiguous) return out(m.entries, 'title', true);
      if (m) return out([m.entries[0]], 'title', false, 'This file’s title matches episodes that aren’t next to each other (' + m.entries.map(function (e) { return 'E' + pad2(e.number); }).join(', ') + '). Check it.');
    }
    // 2. Numbers, read the way this show's files are numbered. (No number, and no title card read: no guess.)
    if (noNumber) return null;
    // This season's names are numbered another way than the list (most title cards read in it named other episodes than
    // the names say): a number alone is a guess, asked about.
    var offNote = 'Known only by its file name, and this season’s file names are numbered differently from the list (most of the title cards Shelf read in it named other episodes). Check it, or use Inspect… to find its title cards.';
    var entries = seasonEntries(list, season);
    var n = parsed.episode || 1, end = parsed.episodeEnd || (hour ? n + 1 : n);
    if (ctx.mode === 'halfhours') {
      var groups = halfHourGroups(entries);
      var g1 = groups[n - 1], g2 = groups[end - 1] || g1;
      if (!g1) return null;
      return out(g1.concat(g2 === g1 ? [] : groups.slice(n, end).reduce(function (a, g) { return a.concat(g); }, [])), 'halfhour', ctx.sure !== false && !ctx.namesOff, ctx.namesOff ? offNote : '');
    }
    var a = entries.filter(function (e) { return e.number === n; })[0];
    if (!a) return null;
    var b = entries.filter(function (e) { return e.number === end; })[0] || a;
    var picked = entries.filter(function (e) { return e.number >= a.number && e.number <= b.number; });
    var r = out(picked, 'number', ctx.sure !== false && !ctx.namesOff, ctx.namesOff ? offNote : '');
    if (ctx.sure === false && !r.note) r.note = 'This show splits each half-hour into separate cartoons. Is this file one cartoon or a whole half-hour? Answer on the show’s shelf, at the top of its files.';
    return r;
  }


  var WIN_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(\..*)?$/i;

  // Make a string safe to use as ONE file or folder name on macOS, Windows and Linux.
  // Titles come from online databases, so treat them as untrusted.
  function safeName(s) {
    var out = String(s || '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '') // control + bidi tricks
      .replace(/\s*:\s*/g, ' - ')
      .replace(/[\/\\]/g, '-')
      .replace(/[*?"<>|]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[. ]+/, '')        // no hidden files, no "..": nothing that climbs folders
      .replace(/[. ]+$/, '')        // Windows drops trailing dots/spaces
      .trim();
    if (out.length > 150) out = out.slice(0, 150).replace(/[. ]+$/, '');
    if (!out) out = 'Unknown';
    if (WIN_RESERVED.test(out)) out = '_' + out;
    return out;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /**
   * Build the Plex path for a matched file.
   * match: movie { title, year, id } or episode { show, showYear, season, episode, episodeTitle, id }
   * opts: { movieIds: bool, showYear: bool, quality: '1080p BluRay' (added to the file name only) }
   * Returns { folder: [..segments], file }
   */
  function plexName(parsed, match, opts) {
    opts = opts || {};
    var ext = parsed.ext;
    var subSuffix = '';
    if (parsed.isSubtitle) {
      subSuffix = (parsed.lang ? '.' + parsed.lang : '') + (parsed.subFlags.length ? '.' + parsed.subFlags.join('.') : '');
    }
    // Plex ignores text after " - " (e.g. "Pulp Fiction (1994) - 1080p.mkv"), so quality goes there.
    var q = opts.quality ? safeName(String(opts.quality).replace(/[{}\[\]()]/g, '')).slice(0, 40) : '';
    var qTag = q && q !== 'Unknown' ? ' - ' + q : '';
    if (match.type === 'movie') {
      var year = parseInt(match.year, 10);
      var name = safeName(match.title) + (year > 1800 ? ' (' + year + ')' : '');
      var tmdbId = parseInt(match.id, 10);
      var idTag = opts.movieIds && tmdbId > 0 ? ' {tmdb-' + tmdbId + '}' : '';
      // Plex's edition tag goes on the folder and the file; a split movie's part ends the name
      // ("… - pt1"), and then the quality is left out so the part stays the last thing Plex reads.
      var edition = opts.edition !== undefined ? opts.edition : parsed.edition;
      edition = edition ? safeName(String(edition).replace(/[{}\[\]]/g, '')).slice(0, 32).replace(/[. ]+$/, '') : '';
      var edTag = edition && edition !== 'Unknown' ? ' {edition-' + edition + '}' : '';
      var part = opts.part !== undefined ? opts.part : parsed.part;
      var partTag = /^(cd|disc|dvd|pt)[1-9]$/.test(part || '') ? ' - ' + part : '';
      return { folder: ['Movies', name + idTag + edTag], file: name + idTag + edTag + (partTag || qTag) + subSuffix + '.' + ext };
    }
    var showYear = parseInt(match.showYear, 10);
    var season = Math.max(0, parseInt(match.season, 10) || 0);
    var episode = Math.max(0, parseInt(match.episode, 10) || 0);
    var show = safeName(match.show) + (opts.showYear && showYear > 1800 ? ' (' + showYear + ')' : '');
    // {tmdb-387} / {tvdb-75886} in the show folder tells Plex exactly which show this is.
    var showTag = /^(tmdb|tvdb)-\d{1,9}$/.test(match.idTag || '') ? ' {' + match.idTag + '}' : '';
    var end = parseInt(match.episodeEnd, 10);
    var se = 'S' + pad2(season) + 'E' + pad2(episode) + (end > episode ? '-E' + pad2(end) : '');
    var ep = match.episodeTitle ? ' - ' + safeName(match.episodeTitle) : '';
    // One episode in two files: "… - pt1" last, and then no quality, as for movies. (Not on "The Siege (1)", an episode of
    // its own that a file named "The Siege - pt1".)
    var tvPart = match.part !== undefined ? match.part : parsed.part;
    if (!/^pt[1-9]$/.test(tvPart || '') || (match.part === undefined && /\(\d+\)$|\bpart\s+(?:\d+|one|two|three|i+)\)?$/i.test(match.episodeTitle || ''))) tvPart = '';
    // For TV, Plex reads text after the episode number as a matching hint, unless it's in brackets.
    var tvQ = q && q !== 'Unknown' ? ' [' + q + ']' : '';
    return {
      folder: ['TV Shows', show + showTag, season === 0 ? 'Specials' : 'Season ' + pad2(season)],
      file: show + ' - ' + se + ep + (tvPart ? ' - ' + tvPart : tvQ) + subSuffix + '.' + ext
    };
  }

  var api = {
    parseFilename: parseFilename,
    parsePath: parsePath,
    findDuplicates: findDuplicates,
    findOtherHalves: findOtherHalves,
    partsOf: partsOf,
    keepFor: keepFor,
    resolveEpisode: resolveEpisode,
    nameWasOff: nameWasOff,
    doubtNames: doubtNames,
    matchByTitle: matchByTitle,
    cardSpot: cardSpot,
    boundarySpot: boundarySpot,
    CLEAR_READ: CLEAR_READ,
    tooShortFor: tooShortFor,
    matchCardText: matchCardText,
    otherCardWords: otherCardWords,
    matchHeard: matchHeard,
    heardWords: heardWords,
    joinNames: joinNames,
    detectNumbering: detectNumbering,
    halfHourGroups: halfHourGroups,
    qualityLabel: qualityLabel,
    titleSimilarity: titleSimilarity,
    rankCandidates: rankCandidates,
    plexName: plexName,
    safeName: safeName,
    subtitleStem: function (base) { return peelSubtitle(String(base || '')).base; },
    VIDEO_EXT: VIDEO_EXT,
    SUB_EXT: SUB_EXT,
    AUDIO_EXT: AUDIO_EXT,
    LYRICS_EXT: LYRICS_EXT
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ShelfParser = api;
})(this);
