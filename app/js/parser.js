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

  function normEp(s) {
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

  // --- Title cards read from the video (on this computer) ----------------------
  // OCR on cartoon lettering is messy ("JeliFistNg", "RipPap Pants"), but Shelf only has to
  // pick from the show's own episode titles, so a close-enough match is enough.
  var squashCache = new Map();
  function squash(s) {
    var str = String(s || '');
    var hit = squashCache.get(str);
    if (hit !== undefined) return hit;
    var out = str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
    if (squashCache.size > 50000) squashCache.clear();
    squashCache.set(str, out);
    return out;
  }
  // Letters cartoon lettering is often misread as each other ("HeRmbidyAn" for "MeRmaidMan"): mixing
  // these up counts as half a mistake.
  var LOOKALIKE = {};
  ['mnhr', 'aeocu', 'bhdp', 'il1tj', 'yvu', 's5z', 'gq9', 'o0', 'wv', 'kx'].forEach(function (g) {
    for (var x = 0; x < g.length; x++) for (var y = 0; y < g.length; y++) if (x !== y) LOOKALIKE[g[x] + g[y]] = 1;
  });
  function subCost(a, b) { return a === b ? 0 : LOOKALIKE[a + b] ? 0.5 : 1; }
  // The same costs doubled as exact integers (0, 1, 2) so DP loops stay in Int32 without float conversions.
  var COST2 = new Uint8Array(128 * 128).fill(2);
  for (var ci = 0; ci < 128; ci++) COST2[ci * 128 + ci] = 0;
  Object.keys(LOOKALIKE).forEach(function (k) { COST2[k.charCodeAt(0) * 128 + k.charCodeAt(1)] = 1; });
  var codesCache = new Map();
  function codes(s) {
    var hit = codesCache.get(s);
    if (hit !== undefined) return hit;
    var a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); a[i] = c < 128 ? c : 127; }
    if (codesCache.size > 50000) codesCache.clear();
    codesCache.set(s, a);
    return a;
  }
  // Fewest edits to turn `t` into some stretch of `s` (approximate substring search).
  var fbPrev = new Int32Array(64), fbCur = new Int32Array(64);
  function fuzzyFindCodes(tc, s) {
    var n = tc.length;
    if (n + 1 > fbPrev.length) { fbPrev = new Int32Array(n + 1); fbCur = new Int32Array(n + 1); }
    var prev = fbPrev, cur = fbCur, best = n << 1;
    for (var i = 0; i <= n; i++) prev[i] = i << 1;
    var sLen = s.length;
    for (var j = 0; j < sLen; j++) {
      var sj = s.charCodeAt(j); if (sj > 127) sj = 127;
      var row = sj << 7;
      var left = 0, diag = 0;
      cur[0] = 0; // a match may start anywhere in s
      for (var k = 1; k <= n; k++) {
        var up = prev[k];
        var a = up + 2, b = left + 2, c = diag + COST2[row + tc[k - 1]];
        diag = up;
        left = a < b ? (a < c ? a : c) : (b < c ? b : c);
        cur[k] = left;
      }
      if (left < best) { best = left; if (best === 0) return 0; }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return best * 0.5;
  }
  function fuzzyFind(t, s) { return fuzzyFindCodes(codes(t), s); }
  // Words of a title or a reading, lower-case, without accents or apostrophes ("SpongeBob's" → "spongebobs").
  var cwCache = new Map();
  function cardWordsRaw(s) {
    var str = String(s || '');
    var hit = cwCache.get(str);
    if (hit !== undefined) return hit;
    var out = str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/['’`]/g, '')
      .split(/[^a-z0-9]+/).filter(Boolean);
    if (cwCache.size > 50000) cwCache.clear();
    cwCache.set(str, out);
    return out;
  }
  function cardWords(s) { return cardWordsRaw(s).slice(); }
  var edCache = new Map();
  var edPrev = new Int32Array(64), edCur = new Int32Array(64);
  function editDist(a, b, cap) {
    var al = a.length, bl = b.length;
    if (al > bl ? al - bl > cap : bl - al > cap) return cap + 1;
    if (a === b) return 0;
    if (bl + 1 > edPrev.length) { edPrev = new Int32Array(bl + 1); edCur = new Int32Array(bl + 1); }
    var prev = edPrev, cur = edCur, cap2 = cap * 2, out = -1;
    // Banded exact DP: any cell with |x - y| > cap has cost > cap (indels cost 1.0 = 2 in COST2).
    var initHi = Math.min(bl, cap);
    for (var i = 0; i <= initHi; i++) prev[i] = i << 1;
    for (var x = 1; x <= al; x++) {
      var y0 = x - cap; if (y0 < 1) y0 = 1;
      var y1 = x + cap; if (y1 > bl) y1 = bl;
      var low = 9999;
      var left = y0 === 1 ? (x << 1) : 9999;
      var diag = y0 === 1 ? ((x - 1) << 1) : prev[y0 - 1];
      if (y0 === 1) cur[0] = left;
      var ax = a.charCodeAt(x - 1); if (ax > 127) ax = 127;
      var row = ax << 7;
      var prevHi = Math.min(bl, (x - 1) + cap);
      for (var y = y0; y <= y1; y++) {
        var up = y <= prevHi ? prev[y] : 9999;
        var by = b.charCodeAt(y - 1); if (by > 127) by = 127;
        var p = up + 2, q = left + 2, r = diag + COST2[row + by];
        diag = up;
        left = p < q ? (p < r ? p : r) : (q < r ? q : r);
        cur[y] = left;
        if (left < low) low = left;
      }
      if (low > cap2) { out = cap + 1; break; }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return out >= 0 ? out : prev[bl] * 0.5;
  }
  // (Also "it", "is", "do", "be": "WHAT should we do today?", sung in a Phineas and Ferb, isn't "What Do It Do?".)
  var CARD_STOP = { the: 1, a: 1, an: 1, of: 1, and: 1, in: 1, to: 1, for: 1, on: 1, at: 1, or: 1, not: 1, it: 1, is: 1, do: 1, be: 1 };
  // (...though "What Do It Do?" read letter for letter is still that title, not a one-word one.)
  var CARD_SHORT = { it: 1, is: 1, do: 1, be: 1 };
  var CARD_EVERYDAY = {}; ('what whats who whos how why where wheres when you your we me my all one two get got go out up no yes day time new ' +
    'big good best this that thats there theres here heres now let lets happy birthday').split(' ').forEach(function (w) { CARD_EVERYDAY[w] = 1; });
  // How much of a title's words appear in what was read (each word allowed a few OCR slips, more for long words).
  // Readings of the same frame are pooled: one version may catch "SPONGEBOB'S", another "LAST", another "STAND".
  // How a word of a title shows up in a set of words read: 1 = clearly, 0 < x < 1 = a near miss
  // of a long word, 'weak' = a 4-letter word with one wrong letter (only trusted next to another word).
  function wordHit(w, tokens, blob) {
    if (tokens.indexOf(w) >= 0) return 1;
    if (w.length <= 5 || CARD_EVERYDAY[w]) {
      // Short words (and everyday contractions like "where's"): exact, or (5+ letters) at most one wrong letter.
      var one = function (t) { return t.length === w.length && editDist(w, t, 1) <= 1; };
      if (w.length >= 5 && tokens.some(one)) return 1;
      if (w.length === 4 && tokens.some(one)) return 'weak';
      return 0;
    }
    var cap = w.length <= 8 ? 2 : 3, bestD = 99;
    tokens.forEach(function (t) { if (Math.abs(t.length - w.length) <= cap + 1) bestD = Math.min(bestD, editDist(w, t, cap + 1)); });
    // Words the reader ran together ("garyinlove"): look inside the joined text too.
    if (blob) bestD = Math.min(bestD, fuzzyFind(w, blob) + 1);
    // Long words: a near miss earns part of the credit ("ShONGERDE'S" ≈ "SpongeBob's").
    return bestD <= cap ? 1 : bestD <= Math.floor(w.length * 0.45) ? 1 - bestD / w.length : 0;
  }
  // Read cleanly: exactly, or (5+ letters) with a single slip. Every match needs one such word.
  function cleanHit(w, tokens) {
    if (tokens.indexOf(w) >= 0) return true;
    return w.length >= 5 && tokens.some(function (t) { return Math.abs(t.length - w.length) <= 1 && editDist(w, t, 1) <= 1; });
  }
  // A 4-letter title word (ws[i]) read with one wrong letter in reading rt counts only when another of the title's
  // words was read cleanly there too, in another word of that reading: "GARY iN LoVE" holds a likeness of "Wary" only
  // in its "GARY", which is the other word of Wary Gary itself — one word read, not two.
  function weakBacked(ws, i, rt) {
    var w = ws[i];
    if (wordHit(w, rt) !== 'weak') return false;
    for (var a = 0; a < rt.length; a++) {
      var t = rt[a];
      if (t.length !== w.length || editDist(w, t, 1) > 1) continue;
      var rest = rt.slice(0, a).concat(rt.slice(a + 1));
      if (ws.some(function (o, k) { return k !== i && !CARD_STOP[o] && o.length >= 4 && cleanHit(o, rest); })) return true;
    }
    return false;
  }
  // Two words read a letter apart (t, and u, already standing for a word of the title), each in some version of the
  // frame but never in the same one, are one word on screen read two ways ("GARY" in one version, "Gay" in another),
  // not two words, unless t is itself one of the title's words, letter for letter.
  function oneWordTwice(t, u, ws, perReading) {
    if (t === u || u.length < 4 || ws.indexOf(t) >= 0 || Math.abs(t.length - u.length) > 1 || editDist(t, u, 1) > 1) return false;
    var withT = false, withU = false;
    for (var r = 0; r < perReading.length; r++) {
      var hasT = perReading[r].indexOf(t) >= 0, hasU = perReading[r].indexOf(u) >= 0;
      if (hasT && hasU) return false;
      withT = withT || hasT; withU = withU || hasU;
    }
    return withT && withU;
  }
  // How much of a title's words appear in what was read. Readings of the same frame are pooled: one
  // version may catch "SPONGEBOB'S", another "LAST", another "STAND".
  // found (optional): the title's real words that were read are added to it (to compare two titles' evidence).
  function wordScore(title, tokens, blob, perReading, found, clean, perReadingSrc) {
    var ws = cardWords(title).filter(function (w, i, a) { return a.indexOf(w) === i; }); // "Mine … Mine" counts once
    var hit = ws.map(function (w) { return wordHit(w, tokens, blob); });
    // A title with only one short real word ("Not Normal", "Pickles") rests on that word alone,
    // so it has to be read nearly right: at most one slip. (Long words are evidence enough.)
    var real = ws.filter(function (w) { return !CARD_STOP[w]; });
    // A one-word title must stand out: read in a short, clean reading (the title on its own), or in
    // at least two versions of the frame. Inside a jumble ("Gone a A rr RS \ - LIN — ER") it's chance.
    // A title whose real words are all everyday ones ("What Do It Do?": "what"; "For Here or to Go": "here", "go")
    // is never made by those words alone: signs like "ORDER HERE" and dialogue contain them everywhere. Only the whole
    // title, letter for letter, counts.
    if (real.length && real.every(function (w) { return !!CARD_EVERYDAY[w]; })) return 0;
    if (real.length === 1) {
      var w1 = real[0], j1 = ws.indexOf(w1);
      var homes = [], homeSrc = {};
      perReading.forEach(function (rt, idx) {
        var h = wordHit(w1, rt);
        if (h === 1 || h === 'weak' || h >= 0.5) {
          homes.push({ rt: rt, idx: idx });
          homeSrc[perReadingSrc ? perReadingSrc[idx] : idx] = 1;
        }
      });
      // (On its own means read exactly there: one letter off, once, among a frame's many readings is chance — "pater" in
      // "} 1) CET pater" was "The Paper" in a Patchy the Pirate scene. One letter off counts when two readings have it.)
      var alone = homes.some(function (hm) {
        var rt = hm.rt, idx = hm.idx;
        var maxTok = ws.length === 1 && w1.length <= 4 ? 1 : 3;
        if (rt.length > maxTok || rt.indexOf(w1) < 0) return false;
        if (!clean) return true;
        var raw = clean[idx] || '';
        if (!raw) return true;
        var nonSp = raw.replace(/\s+/g, '').length, alnum = raw.replace(/[^a-z0-9]/gi, '').length;
        return cardWords(raw).length <= maxTok && (!nonSp || alnum >= nonSp * 0.65);
      });
      if (!alone && Object.keys(homeSrc).length < 2) hit[j1] = 0;
      // ...and even a long one-word title allows only about one slip per four letters.
      else if (w1.length >= 9 && !tokens.some(function (t) { var cap1 = Math.floor(w1.length / 4); return Math.abs(t.length - w1.length) <= cap1 && editDist(w1, t, cap1) <= cap1; })) hit[j1] = 0;
    }
    if (real.length === 1 && real[0].length <= 8) {
      var only = real[0], i0 = ws.indexOf(only);
      // (Run together with other words, it's looked for inside one word the reader read, not across two: "Sou DwArd",
      // a half-read Squidward, holds "udward", one letter from "UpWard", only once its two words are joined — and
      // "UDWARD'S" / "SOUIDWARD'S" alone mustn't match a short word fuzzily buried inside it either.)
      var close = only.length <= 5 ? hit[i0] : tokens.some(function (t) { return Math.abs(t.length - only.length) <= 1 && editDist(only, t, 1) <= 1; }) ||
        tokens.some(function (t) { return t.length > only.length && t.indexOf(only) >= 0; });
      if (!close || close === 'weak') hit[i0] = 0;
    }
    // A 4-letter word with one wrong letter only counts when another word of the title was read
    // clearly in the same reading ("ROBEO DALE" is Rodeo Daze; "wary" here and "LONE" there isn't).
    hit = hit.map(function (h, i) {
      if (h !== 'weak') return h;
      return perReading.some(function (rt) { return weakBacked(ws, i, rt); }) ? 1 : 0;
    });
    // One word read can only stand for one word of the title ("Might" can't be both "Night" and "Light").
    var used = {};
    ws.map(function (w, i) { return i; }).sort(function (x, y) { return ws[y].length - ws[x].length; }).forEach(function (i) {
      if (!(hit[i] >= 0.5) || CARD_STOP[ws[i]]) return;
      var w = ws[i], cap = w.length <= 5 ? 1 : w.length <= 8 ? 2 : 3;
      var mine = tokens.filter(function (t) { return Math.abs(t.length - w.length) <= cap && editDist(w, t, cap) <= cap; });
      if (!mine.length) return; // found inside run-together text: nothing to share
      var free = mine.filter(function (t) { return !used[t]; });
      if (!free.length) { hit[i] = 0; return; }
      free.sort(function (x, y) { return editDist(w, x, cap) - editDist(w, y, cap); });
      used[free[0]] = 1;
      tokens.forEach(function (t) { if (!used[t] && oneWordTwice(t, free[0], ws, perReading)) used[t] = 1; });
    });
    var total = 0, got = 0, strong = false, words = 0, hits = 0;
    ws.forEach(function (w, i) {
      var stop = !!CARD_STOP[w], weight = stop ? 1 : w.length, credit = hit[i];
      total += weight;
      if (!stop) words++;
      if (credit >= 1 && !stop && w.length >= 4 && (cleanHit(w, tokens) || ws.length === 1 || w.length >= 9)) strong = true;
      if (credit >= 0.5 && !stop) hits++;
      got += credit * weight;
    });
    // A title with two or more real words needs at least two of them; and one of them read cleanly.
    if (!total || !strong || hits < Math.min(2, words)) return 0;
    if (found) ws.forEach(function (w, i) { if (hit[i] >= 0.5 && !CARD_STOP[w]) found.push(w); });
    return got / total;
  }
  /**
   * Which listed episode a title card's text shows. texts: OCR readings of one card (several
   * versions of the frame). Returns { entry, score } or null if nothing is clearly it.
   */
  // The answer never changes for the same readings and the same list, and working it out is the
  // slowest thing Shelf does on this computer's processor, so each answer is kept (by content).
  var listKeys = new WeakMap(), cardMemo = new Map();
  function listKey(arr) {
    if (!arr) return '';
    var k = listKeys.get(arr);
    if (k === undefined) { k = arr.map(function (e) { return e.season + 'x' + e.number + ':' + e.name; }).join('\u0001'); listKeys.set(arr, k); }
    return k;
  }
  // show: the show's own name, whose logo (at the end of the theme song) is no episode's title card.
  // ---------- What was said in an episode → which episode it is ----------
  // Listening to the start of an episode (desktop/listen.js) gives its words; each episode in the show's list
  // has a title and a description. Words that few episodes share count most (a word in every description,
  // like the show's own name, counts for almost nothing), whole titles and pairs of words ("exploding toilet")
  // count extra. An answer is given only when one episode clearly beats the rest.
  var HEARD_STOP = ('a an and are as at be been but by can could did do does for from get gets got had has have he her here him his how i if ' +
    'in into is it its just like me my no not now of off on one or our out over she so some than that the their them then there these they ' +
    'this those to too up us very was we were what when where which while who why will with would you your yeah okay oh hey well right gonna ' +
    'want going know think let lets see look come go yes all about after again also back because before being both each even first ' +
    'make many more most much new only other own same should still such take thing things through time two way also episode season show').split(' ');
  var heardStop = {}; HEARD_STOP.forEach(function (w) { heardStop[w] = 1; });
  // Everyday words, said in any conversation: they count for about a third as much as rarer ones. (A description
  // that has "absolutely", "nothing" and "doing" fits half of what any cartoon says; "roulette", "fossil", "Pisa" don't.)
  // (As heardWords leaves them: "nothing" → "noth", "everything" → "everyth".)
  var HEARD_COMMON = ('absolutely actually really noth someth anyth everyth doing doesn didn don isn wasn aren won ' +
    'best ever never always good great better worse little big day today tonight night morning people guy man woman ' +
    'kind sure maybe need try said say tell told give put keep call feel mean work real happy fun cool nice love thank ' +
    'please sorry stop wait start help ready done find found week year old last next whole every around away down place ' +
    'home life world everyone everybody anyone someone somebody friend mom dad family kid boy girl hand head live play ' +
    'run walk talk hear watch wanna gotta guess huh wow cause yet already ago long lot lots fine bad hard easy fast ' +
    'together whatever ever happen year minute hour second three four five idea part head left stuff course doesn ' +
    'lady gentlemen evening welcome hello might probably definitely totally kinda sort pretty').split(' ');
  var heardCommon = {}; HEARD_COMMON.forEach(function (w) { heardCommon[w] = 1; });
  function heardWords(s) {
    return String(s || '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ').map(function (w) {
      if (w.length > 5 && /ing$/.test(w)) w = w.slice(0, -3);
      else if (w.length > 5 && /[^e]ed$/.test(w)) w = w.slice(0, -2);
      else if (w.length > 3 && /ies$/.test(w)) w = w.slice(0, -3) + 'y';
      else if (w.length > 4 && /(?:sh|ch|x|ss|z)es$/.test(w)) w = w.slice(0, -2);
      else if (w.length > 4 && /[^su]s$/.test(w)) w = w.slice(0, -1);
      return w;
    }).filter(function (w) { return w.length >= 3 && !heardStop[w] && !/^\d+$/.test(w); });
  }
  /**
   * heard: { text, lines: [{ t, text }] }; entries: the show's episodes [{ season, number, name, about }].
   * opts.seasons: seasons the show's other files turned out to be in (their episodes get a little extra).
   * opts.ignore: words said in most of the show's episodes (its opening: "who are the Mythbusters…"), left out.
   * → { entry, score, margin, words: [the telling words, best first], line: the sentence that shows it } or null.
   */
  function matchHeard(heard, entries, opts) {
    opts = opts || {};
    var rawSaid = heardWords(heard && heard.text);
    var said = opts.ignore ? rawSaid.filter(function (w) { return !opts.ignore[w]; }) : rawSaid;
    if (said.length < 8 || !entries || !entries.length) return null;
    var saidSet = {}, saidTf = {}, saidPairs = {}, at = {}, rawPairs = {};
    said.forEach(function (w, k) { saidSet[w] = 1; saidTf[w] = (saidTf[w] || 0) + 1; (at[w] = at[w] || []).push(k); if (k) saidPairs[said[k - 1] + ' ' + w] = 1; });
    rawSaid.forEach(function (w, k) { if (k) rawPairs[rawSaid[k - 1] + ' ' + w] = 1; });
    // Length-bucketed spoken words for fast 1-edit fuzzy matching of rare proper nouns (character/villain/place names).
    var saidByLen = {};
    Object.keys(saidTf).forEach(function (w) { if (w.length >= 5) (saidByLen[w.length] || (saidByLen[w.length] = [])).push(w); });
    // Two words of a title said close together (within a few words): the title itself, not chance.
    var close = function (a, b) { return (at[a] || []).some(function (i) { return (at[b] || []).some(function (j) { return i !== j && Math.abs(i - j) <= 4; }); }); };
    // A show-wide common word ("test" on MythBusters) is ignored on its own, but still counts when said
    // right next to another, non-ignored word of the same title ("drug test" for "Poppy-Seed Drug Test").
    var titleAdj = function (name, w) {
      for (var k = 0; k < name.length; k++) {
        if (name[k] !== w) continue;
        if (k > 0 && saidSet[name[k - 1]] && rawPairs[name[k - 1] + ' ' + w]) return true;
        if (k + 1 < name.length && saidSet[name[k + 1]] && rawPairs[w + ' ' + name[k + 1]]) return true;
      }
      return false;
    };
    var docs = entries.map(function (e) {
      var name = heardWords(e.name), about = heardWords(e.about), set = {}, pairs = {}, namePairs = {};
      about.forEach(function (w) { set[w] = Math.max(set[w] || 0, 1); });
      // A word of the title counts double when another word of the title is said with it (or it's the whole title).
      name.forEach(function (w, k) {
        var paired = name.some(function (x) { return x !== w && close(w, x); }) ||
          (k > 0 && rawPairs[name[k - 1] + ' ' + w] && (saidSet[name[k - 1]] || saidSet[w])) ||
          (k + 1 < name.length && rawPairs[w + ' ' + name[k + 1]] && (saidSet[name[k + 1]] || saidSet[w]));
        set[w] = name.length === 1 || paired ? 2 : Math.max(set[w] || 0, 1);
        if (k) namePairs[name[k - 1] + ' ' + w] = 1;
      });
      [name, about].forEach(function (ws) { ws.forEach(function (w, k) { if (k) pairs[ws[k - 1] + ' ' + w] = 1; }); });
      var aboutSet = {}; about.forEach(function (w) { aboutSet[w] = 1; });
      return { e: e, set: set, pairs: pairs, namePairs: namePairs, len: Object.keys(set).length, name: name, about: aboutSet };
    });
    var df = {};
    docs.forEach(function (d) { Object.keys(d.set).forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    var N = docs.length, avg = docs.reduce(function (a, d) { return a + d.len; }, 0) / N || 1;
    // How telling a word is: words in many of the show's descriptions (its hosts, "test", "myth") count for
    // next to nothing, however often they're said.
    var floor = 0.35 * Math.log(N + 1);
    var ss = opts.seasons || [], agreed = ss.length >= 5 && Math.max.apply(null, ss) - Math.min.apply(null, ss) <= 1;
    var idf = function (w) { return Math.max(0, Math.log((N + 1) / ((df[w] || 0) + 0.5)) - floor) * (heardCommon[w] ? 0.35 : 1); };
    var rareCap = Math.max(4, N * 0.08), fuzzyCap = Math.max(3, N * 0.02);
    var scored = docs.map(function (d) {
      var sc = 0, hits = [], ab = 0;
      Object.keys(d.set).forEach(function (w) {
        var exact = !!saidSet[w] || !!(opts.ignore && opts.ignore[w] && titleAdj(d.name, w));
        var cnt = exact ? (saidTf[w] || 1) : 0;
        var fuzzy = false;
        // 1-edit fuzzy match ONLY for long rare proper nouns / coined words ("Skulker"/"Sculker", "Technus"/"Teknus"),
        // requiring same first letter and >= 7 chars so common 6-letter English words ("breath"/"breast") never collide.
        if (!exact && w.length >= 7 && !heardCommon[w] && (df[w] || 0) <= Math.min(2, fuzzyCap) && !(opts.ignore && opts.ignore[w])) {
          var w0 = w.charAt(0);
          for (var L = w.length - 1; L <= w.length + 1; L++) {
            var arr = saidByLen[L];
            if (!arr) continue;
            for (var ai = 0; ai < arr.length; ai++) {
              if (arr[ai].charAt(0) === w0 && editDist(w, arr[ai], 1) <= 1) { cnt += saidTf[arr[ai]]; fuzzy = true; }
            }
          }
        }
        if (!cnt) return;
        var v = idf(w); if (v <= 0.05) return;
        // Gentle sublinear TF boost ONLY for exact rare 5+ letter plot words (never common cast/setting words,
        // never 4-letter generic nouns like "pump", and never stacking on 1-word titles like "Treats!").
        var isRare = !fuzzy && w.length >= 5 && !heardCommon[w] && (df[w] || 0) <= rareCap;
        var isSingleTitle = d.name.length === 1 && d.name[0] === w;
        var tfBoost = isRare && !isSingleTitle && cnt > 1 ? Math.min(1.35, 1 + 0.18 * Math.log2(cnt)) : 1;
        var wv = v * tfBoost * (fuzzy ? 0.85 : 1);
        sc += wv * d.set[w]; hits.push({ w: w, v: wv * d.set[w] });
        if (d.about[w]) ab += wv;
      });
      Object.keys(d.pairs).forEach(function (p) {
        var ps = p.split(' ');
        var ok = saidPairs[p] || (d.namePairs[p] && rawPairs[p] && (saidSet[ps[0]] || saidSet[ps[1]]));
        if (ok) sc += 1.5 * (idf(ps[0]) + idf(ps[1])) / 2;
      });
      // Long descriptions share more words by chance (short ones aren't helped: an episode with only a title
      // would otherwise win on one or two common words).
      sc = sc / Math.max(1, 0.6 + 0.4 * d.len / avg);
      ab = ab / Math.max(1, 0.6 + 0.4 * d.len / avg);
      // The show's other files are in these seasons: this file very likely is too (or next to them).
      // (All the more when five or more of them agree on a season or two: season 13's "Flights of Fantasy" isn't in a folder
      // of MythBusters' first season, however much flying the airline-toilet myth has in it.)
      if (opts.seasons && opts.seasons.length) { var f = opts.seasons.some(function (n) { return Math.abs(n - d.e.season) <= 1; }) ? 1.3 : agreed ? 0.5 : 0.75; sc *= f; ab *= f; }
      return { d: d, score: sc, about: ab, hits: hits.sort(function (a, b) { return b.v - a.v; }) };
    }).sort(function (a, b) { return b.score - a.score; });
    // (opts.explain: the best few with their scores and words, for tuning.)
    if (opts.explain) return scored.slice(0, 4).map(function (x) { return { name: x.d.e.name, season: x.d.e.season, number: x.d.e.number, score: Math.round(x.score * 10) / 10, words: x.hits.slice(0, 8).map(function (h) { return h.w + ':' + h.v.toFixed(1); }) }; });
    var best = scored[0], second = scored[1] || { score: 0 };
    // Characters say ordinary words that happen to be in a title ("Good evening, ladies and gentlemen" isn't "Ladies and
    // Gentlemen, Meet Max Modem!"; "the best Cirque I've ever been to" isn't "The Best Lazy Day Ever"). So the answer
    // has to rest mostly on what the episode is about (two fifths of the evidence at least), unless most of its title
    // was heard.
    var heardTitle = function (d) {
      var tw = d.name.filter(function (w, k, a) { return a.indexOf(w) === k; });
      var saidW = function (w) { return !!saidSet[w] || !!(opts.ignore && opts.ignore[w] && titleAdj(d.name, w)); };
      if (tw.length && tw.filter(saidW).length >= Math.max(2, Math.ceil(tw.length * 0.75))) return true;
      // ...or one whole part of it said word for word, if that's no everyday phrase: Mythbusters' titles list their
      // myths ("Explosive Decompression, Frog Giggin', Rear Axle"), and "as we test the myth of explosive decompression"
      // names that episode even where the list has no description.
      var part = String(d.e.name).split(/[,;:&!?()]+|\s[-–]\s/).some(function (pt) {
        var pw = heardWords(pt);
        if (pw.length < 2 || pw.some(function (w) { return heardCommon[w]; })) return false;
        return (at[pw[0]] || []).some(function (i) { return pw.every(function (w, k) { return said[i + k] === w; }); });
      });
      // ...or two of its unusual words ("hic", "boom" for Dora's "Hic-Boom-Ohhh"): only everyday words of a title, said in
      // passing, need the description's backing.
      return part || tw.filter(function (w) { return saidW(w) && !heardCommon[w]; }).length >= 2;
    };
    var titleHeard = !!(best && heardTitle(best.d));
    // A clear winner: well ahead of the next (a little less far ahead will do when the evidence is strong, or when its
    // title was said and the next one's wasn't: "We came to visit the three little piggies" is 8.6 for "Three Little
    // Piggies", 6.1 for "ABC Animals" from "open", "came" and "animal").
    var lead = best && best.score >= 20 && best.hits.length >= 3 ? 1.4 : titleHeard && second.d && !heardTitle(second.d) ? 1.3 : 1.6;
    if (!best || best.score < 4 || best.hits.length < 2 || best.score < second.score * lead) return null;
    if (!titleHeard && best.about < best.score * 0.4) return null;
    var words = best.hits.slice(0, 8).map(function (h) { return h.w; });
    // The sentence that shows it best.
    var line = '', lineScore = 0;
    ((heard && heard.lines) || []).forEach(function (l) {
      var ws = heardWords(l.text), v = 0, seen = {};
      // (Each word once; a word of the title counts double.)
      ws.forEach(function (w) { if (best.d.set[w] && !seen[w]) { seen[w] = 1; v += idf(w) * best.d.set[w]; } });
      if (v > lineScore) { lineScore = v; line = l; }
    });
    return { entry: best.d.e, titled: titleHeard, score: Math.round(best.score * 10) / 10, margin: Math.round(best.score / Math.max(0.1, second.score) * 10) / 10, words: words, line: line ? { t: line.t, text: String(line.text).slice(0, 220) } : null,
      // The runners-up ("season x number" and score): a file whose name gives one of them keeps its name (see resolveEpisode).
      alts: scored.slice(1, 4).filter(function (x) { return x.score > 0; }).map(function (x) { return { key: x.d.e.key || x.d.e.season + 'x' + x.d.e.number, score: Math.round(x.score * 10) / 10 }; }) };
  }

  // inSeason: the episodes of the season the file's name gives and the seasons either side (lists don't agree on
  // where seasons start: TVmaze's SpongeBob season 8 is everyone else's 7). A card from further away counts only
  // when it's read almost perfectly: otherwise the best title of those seasons (when one is read well enough).
  var OTHER_SEASON = 0.85;
  // A reading this good is clear enough to overrule a file's name that gives matching titles and numbers (see resolveFrom).
  var CLEAR_READ = 0.85;
  // notTitle: words this show puts on screen in many of its videos that were never their title (its credits, "Story By
  // Jennifer Keene", learned while reading; see otherCardWords). They're left out of the readings, so "Story" can't
  // pass for "Storm" ("Imperfect Storm") — except where a title has that word itself ("Bee Story"), which still counts
  // for it once more of that title is read too.
  function matchCardText(texts, entries, near, show, inSeason, notTitle) {
    var nt = null;
    (Array.isArray(notTitle) ? notTitle : []).forEach(function (w) { if (typeof w === 'string' && w) (nt = nt || {})[w] = 1; });
    var res = matchCardTextAll(texts, entries, near, show, nt);
    if (!res || !inSeason || !inSeason.length || inSeason.indexOf(res.entry) >= 0 || res.score >= OTHER_SEASON) return res;
    return matchCardTextAll(texts, inSeason, near && near.filter(function (e) { return inSeason.indexOf(e) >= 0; }), show, nt);
  }
  function matchCardTextAll(texts, entries, near, show, nt) {
    // Only words from `nt` that actually occur in these readings can affect the match; keying the cache by those
    // avoids invalidating every earlier video's cached readings each time `notTitle` learns a new word.
    var activeNt = null, ntKey = '';
    if (nt) {
      var rawArr = Array.isArray(texts) ? texts : [texts];
      var present = {};
      for (var ti = 0; ti < rawArr.length; ti++) {
        var rw = cardWords(rawArr[ti]);
        for (var wi = 0; wi < rw.length; wi++) if (nt[rw[wi]]) present[rw[wi]] = 1;
        var lt = letterized(rawArr[ti]);
        if (lt) { var lw = cardWords(lt); for (var li = 0; li < lw.length; li++) if (nt[lw[li]]) present[lw[li]] = 1; }
      }
      var aks = Object.keys(present);
      if (aks.length) { aks.sort(); activeNt = present; ntKey = '\u0002' + aks.join(' '); }
    }
    var key = JSON.stringify(texts) + '\u0002' + listKey(entries || []) + '\u0002' + (near ? listKey(near) : '-') + '\u0002' + (show || '') + ntKey;
    if (cardMemo.has(key)) {
      var hit = cardMemo.get(key);
      return hit && { entry: entries[hit.i], score: hit.score, longer: hit.l >= 0 ? entries[hit.l] : null, lead: hit.lead, words: hit.words };
    }
    var res = matchCardTextNow(texts, entries, near, show, activeNt);
    // "SpongeBob SquarePants" on the logo is one letter-pair away from the episode "SpongeBob SpareParts": a
    // reading that fits the show's name at least as well as the title is the logo, not that episode's card.
    var fit = function (name) {
      var t = squash(name);
      return Math.min.apply(null, (Array.isArray(texts) ? texts : [texts]).map(function (x) { return fuzzyFind(t, squash(x)) / t.length; }).concat([1]));
    };
    if (res && show && !afterShowName(res.entry.name, show) && titleSimilarity(res.entry.name, show) >= 0.6) {
      if (fit(show) <= fit(res.entry.name)) res = null;
    }
    // ...and the same for one long word of the show's name, alone on the logo ("SpongeBob" is two letters from the
    // 1-minute "SpongeGod"): a reading that fits that word at least as well as a one-word title is the logo.
    // (Only a one-word title, and never one with that word in it: "SpongeBob's Last Stand" is no logo.)
    var own = res ? cardWords(res.entry.name).filter(function (w) { return !CARD_STOP[w]; }) : [];
    if (res && show && own.length === 1 && !afterShowName(res.entry.name, show)) {
      cardWords(show).filter(function (w) { return w.length >= 6 && !own.some(function (o) { return o.indexOf(w) === 0; }); }).forEach(function (w) {
        if (res && titleSimilarity(res.entry.name, w) >= 0.6 && fit(w) <= fit(res.entry.name)) res = null;
      });
    }
    // A title whose only real words are the show's own ("To SquarePants or Not to SquarePants") is on the logo at the end
    // of every opening: it's that title only when the whole of it is read, letter for letter, small words and all.
    if (res && show && own.length && own.every(function (w) { return cardWords(show).indexOf(w) >= 0; }) && fit(res.entry.name) > 0.15) res = null;
    if (cardMemo.size > 20000) cardMemo.clear();
    cardMemo.set(key, res && { i: entries.indexOf(res.entry), score: res.score, l: res.longer ? entries.indexOf(res.longer) : -1, lead: res.lead, words: res.words });
    return res;
  }
  // Opening credits ("Story by Jon Colton Barry", "Storyboards by …", "Created by …") are read on the frames around a
  // title card. Their words aren't part of any title, and "Story" or "Written" in them made titles like "Bee Story"
  // seem read: from the credit's first word to the end of its line is left out. (OCR slips: "Storvbsards By".)
  var CREDIT_LINE = /\b(?:s[tr][o0er]r[a-z]*|brery|writ[a-z]*|direct[a-z]*|creat[a-z]*|develop[a-z]*|produc[a-z]*|teleplay|music|animat[a-z]*|supervis[a-z]*|executive|starring|voices?)\b[^\n]{0,30}?\bb[yv]\b[^\n]*/gi;
  function dropCredits(x) { return String(x || '').replace(CREDIT_LINE, ' '); }
  // What one video read on screen besides its titles (credits that slip past the above, a logo, the channel's mark):
  // the words of its readings that aren't in the titles found in it, each once. Those read like this in many of a
  // show's videos are its usual words (matchCardText's notTitle). (Words of 4 letters or more: shorter ones are mostly
  // specks read as letters, "pry", "ree", in every jumble.)
  function otherCardWords(readings, titles) {
    var theirs = {}, out = {};
    (titles || []).forEach(function (n) { cardWords(n).forEach(function (w) { theirs[w] = 1; }); });
    (readings || []).forEach(function (x) { cardWords(x).forEach(function (w) { if (w.length >= 4 && w.length <= 20 && /^[a-z]+$/.test(w) && !CARD_STOP[w] && !theirs[w]) out[w] = 1; }); });
    return Object.keys(out);
  }
  // A title that starts with the show's name ("Phineas and Ferb Get Busted!", "Phineas and Ferb's Quantum Boogaloo"):
  // the words after it. The show's name is on its logo and on many of its titles, so only the rest tells them apart.
  function afterShowName(name, show) {
    var sw = cardWords(show), nw = cardWords(name);
    if (!sw.length || nw.length <= sw.length || sw.some(function (w, i) { return nw[i] !== w && !(i === sw.length - 1 && nw[i] === w + 's'); })) return null;
    var rest = nw.slice(sw.length).join(' ');
    return squash(rest).length >= 5 ? rest : null;
  }
  // A reading without the show's usual words (nt), except those of the title it's held against (own).
  function dropUsual(x, nt, own) {
    return x.split(/(\s+)/).map(function (c) { var ws = cardWords(c); return ws.length && ws.every(function (w) { return nt[w] && !own[w]; }) ? ' ' : c; }).join('');
  }
  // How many of a list's titles have each word (memoised per list).
  var wordCounts = new WeakMap();
  function titleWordCounts(entries) {
    var c = wordCounts.get(entries);
    if (c) return c;
    c = {};
    entries.forEach(function (e) { if (e.number != null) cardWords(e.name).filter(function (w, i, a) { return a.indexOf(w) === i; }).forEach(function (w) { c[w] = (c[w] || 0) + 1; }); });
    wordCounts.set(entries, c);
    return c;
  }
  // The word a rough reading has to show for a title to count (null: none needed). Words many of the show's titles
  // share ("Krusty" is in 14 SpongeBob titles, "Bikini Bottom" in 16) are on screen all the time too (the Krusty Krab's
  // sign), so they can't tell one title from another:
  //  - read only as a likeness letter for letter (none of its words read): the title's rarest word, when it's clearly
  //    rarer than another of its words (the logo's jumble is 0.6 like "Night Light", with no "Light" in it; "Bucket"
  //    and "Sweet" are about as common, so "BuekeT Bucket" is enough for "Bucket Sweet Bucket");
  //  - its words read, but only common ones: its rarest word, when that one isn't common.
  function wordNeeded(top, entries) {
    var c = titleWordCounts(entries || []), n = function (w) { return c[w] || 0; };
    // (A title that starts with the show's name is judged by the rest: see afterShowName.)
    var ws = cardWords(top.judged || top.entry.name).filter(function (w, i, a) { return a.indexOf(w) === i && !CARD_STOP[w] && w.length >= 4; });
    if (ws.length < 2) return null;
    var common = Math.max(6, Math.round((entries || []).length / 100));
    var rarest = ws.slice().sort(function (x, y) { return n(x) - n(y) || y.length - x.length; })[0];
    if (!top.ws) { var most = Math.max.apply(null, ws.map(n)); return most >= 3 && n(rarest) * 2 <= most ? rarest : null; }
    // (Read means read as a word: a long word's loose likeness somewhere in a jumble ("Clarinetland" in the readings of a
    // door sign saying "SQUIDWARD") doesn't count.)
    var read = ws.filter(function (w) { return wordHit(w, top.tokens || [], null) === 1; });
    if (n(rarest) < common && read.length && read.every(function (w) { return n(w) >= common; })) return rarest;
    // A title resting on a character's name, read roughly ("SOUIDWRRD'S" on that door sign), while its own word got only
    // the part credit of a few letters in the right order: that word has to be there after all.
    if (wordHit(rarest, top.tokens || [], top.blob) === 1) return null;
    var strong = ws.filter(function (w) { return w !== rarest && wordHit(w, top.tokens || [], top.blob) === 1; });
    // (Every word it rests on a common one: "THAT ... FEELING" read cleanly is That Sinking Feeling, "Sinking" unread.)
    var least = Math.min.apply(null, strong.map(n));
    return strong.length && least >= 3 && n(rarest) * 2 <= least ? rarest : null;
  }
  function shortTitleRead(top) {
    var ws = cardWords(top.judged || top.entry.name).filter(function (w) { return !CARD_STOP[w]; });
    if (!ws.length || ws.some(function (w) { return w.length > 3; })) return true;
    return (top.clean || []).some(function (x) {
      var rw = cardWords(x);
      if (rw.length > ws.length + 3) return false;
      // (Two thirds of its words, each exactly or one letter off ("Sp: Day"), and at least half of them exactly: the "vs."
      // of "vs. The Big One" may be too small to read.)
      var exact = ws.filter(function (w) { return rw.indexOf(w) >= 0; }).length;
      var found = ws.filter(function (w) { return rw.some(function (t) { return t === w || (t.length >= 2 && Math.abs(t.length - w.length) <= 1 && editDist(w, t, 1) <= 1); }); }).length;
      return exact * 2 >= ws.length && found * 3 >= ws.length * 2;
    });
  }
  // Was it read? As a word (see wordHit, without the loose likeness across readings), or letter for letter inside one
  // reading with at most a third of it wrong.
  function rarestRead(top, entries) {
    var w = wordNeeded(top, entries);
    if (!w || wordHit(w, top.tokens || [], null) === 1) return true;
    return (top.s || []).some(function (x) { return fuzzyFind(w, x) <= Math.floor(w.length / 3); });
  }
  // A title read letter for letter (one slip at most), from the start of one of a reading's words on.
  function startsAWord(name, clean) {
    var t = squash(name);
    return (clean || []).some(function (x) {
      var ws = cardWords(x);
      for (var k = 0; k < ws.length; k++) {
        var s = ws.slice(k).join('');
        for (var L = t.length - 1; L <= t.length + 1; L++) if (L > 0 && s.length >= L && editDist(t, s.slice(0, L), 1) <= 1) return true;
      }
      return false;
    });
  }
  // Lettering read with digits for letters ("G00 600 Eas" for "Goo Goo Gas"): the same reading with them as letters.
  // Only a reading that mixes them inside a word (a real number, "20,000", stays as it is), and only short numbers.
  var DIGIT_LETTER = { 0: 'o', 1: 'l', 5: 's', 6: 'g', 8: 'b' };
  function letterized(x) {
    var s = String(x || '');
    var y = s.replace(/(^|\s)\(([A-Za-z]{2,})/g, '$1C$2');
    if (/[a-z][0-9]|[0-9][a-z]/i.test(y)) {
      y = y.replace(/[A-Za-z0-9]+/g, function (tok) {
        return /[A-Za-z]/.test(tok) || tok.length <= 4 ? tok.replace(/[01568]/g, function (d) { return DIGIT_LETTER[d]; }) : tok;
      });
    }
    return y !== s ? y : null;
  }
  // Fast view-aware helpers used by matchCardTextNow (identical semantics to wordHit / cleanHit / wordScore).
  function cleanHitFast(w, view) {
    var cached = view.chCache.get(w);
    if (cached !== undefined) return cached;
    var res = view.tokenSet.has(w);
    if (!res && w.length >= 5) {
      var byLen = view.tokensByLen;
      outer: for (var L = w.length - 1; L <= w.length + 1; L++) {
        var arr = byLen[L];
        if (!arr) continue;
        for (var i = 0; i < arr.length; i++) if (editDist(w, arr[i], 1) <= 1) { res = true; break outer; }
      }
    }
    view.chCache.set(w, res);
    return res;
  }
  function wordHitFast(w, view) {
    var cached = view.whCache.get(w);
    if (cached !== undefined) return cached;
    var res = 0;
    if (view.tokenSet.has(w)) {
      res = 1;
    } else if (w.length <= 5 || CARD_EVERYDAY[w]) {
      var same = view.tokensByLen[w.length];
      if (same) {
        if (w.length >= 5) {
          for (var i = 0; i < same.length; i++) if (editDist(w, same[i], 1) <= 1) { res = 1; break; }
        } else if (w.length === 4) {
          for (var j = 0; j < same.length; j++) if (editDist(w, same[j], 1) <= 1) { res = 'weak'; break; }
        }
      }
    } else {
      var cap = w.length <= 8 ? 2 : 3, bestD = 99, byLen = view.tokensByLen;
      var lo = Math.max(1, w.length - cap - 1), hi = w.length + cap + 1;
      for (var L = lo; L <= hi; L++) {
        var arr = byLen[L];
        if (!arr) continue;
        for (var k = 0; k < arr.length; k++) {
          var d = editDist(w, arr[k], cap + 1);
          if (d < bestD) { bestD = d; if (bestD <= cap) break; }
        }
        if (bestD <= cap) break;
      }
      if (bestD > cap && view.blob) bestD = Math.min(bestD, fuzzyFindCodes(codes(w), view.blob) + 1);
      res = bestD <= cap ? 1 : bestD <= Math.floor(w.length * 0.45) ? 1 - bestD / w.length : 0;
    }
    view.whCache.set(w, res);
    return res;
  }
  function wordScoreFast(f, view, found) {
    var ws = f.wsUniq, realIdx = f.realIdx, realLen = realIdx.length;
    if (!f.totalWeight || !realLen || f.everydaySingle) return 0;
    var byLen = view.tokensByLen;
    if (realLen === 1) {
      var j1 = realIdx[0], w1 = ws[j1];
      if (w1.length < 4) {
        // Very short single-word/numeric titles ("13", "Ugh", "Fly"): require an exact standalone token match
        // (never fuzzy/substring) seen cleanly on its own or across 2+ distinct readings.
        if (!view.tokenSet.has(w1)) return 0;
        var sHomeSrc = {}, sHomeCount = 0, sAlone = false;
        var sPerR = view.perReading, sPerSrc = view.cleanSrc, sAlnumOk = view.cleanAlnumOk;
        for (var sri = 0; sri < sPerR.length; sri++) {
          var srt = sPerR[sri];
          if (srt.indexOf(w1) >= 0) {
            var ssk = sPerSrc ? sPerSrc[sri] : sri;
            if (!sHomeSrc[ssk]) { sHomeSrc[ssk] = 1; sHomeCount++; }
            if (!sAlone && srt.length <= 2 && sAlnumOk[sri]) sAlone = true;
          }
        }
        if (!sAlone && sHomeCount < 2) return 0;
        var sGot = w1.length;
        for (var ssi = 0; ssi < ws.length; ssi++) {
          if (ssi === j1) continue;
          var ssh = wordHitFast(ws[ssi], view);
          if (ssh > 0) sGot += ssh;
        }
        if (found) found.push(w1);
        return sGot / f.totalWeight;
      }
      if (w1.length <= 5) {
        var h5 = wordHitFast(w1, view);
        if (!h5 || h5 === 'weak') return 0;
      } else if (w1.length <= 8) {
        var close = false;
        outerC: for (var Lc = w1.length - 1; Lc <= w1.length + 1; Lc++) {
          var ac = byLen[Lc];
          if (!ac) continue;
          for (var ic = 0; ic < ac.length; ic++) if (editDist(w1, ac[ic], 1) <= 1) { close = true; break outerC; }
        }
        if (!close) {
          var toks = view.tokens;
          for (var it = 0; it < toks.length; it++) if (toks[it].length > w1.length && toks[it].indexOf(w1) >= 0) { close = true; break; }
        }
        if (!close) return 0;
      } else {
        var cap1 = Math.floor(w1.length / 4), ok9 = false;
        outer9: for (var L9 = w1.length - cap1; L9 <= w1.length + cap1; L9++) {
          var a9 = byLen[L9];
          if (!a9) continue;
          for (var i9 = 0; i9 < a9.length; i9++) if (editDist(w1, a9[i9], cap1) <= cap1) { ok9 = true; break outer9; }
        }
        if (!ok9) return 0;
      }
      var h1 = wordHitFast(w1, view);
      if (!(h1 >= 0.5)) return 0;
      if (!(h1 >= 1 && w1.length >= 4 && (cleanHitFast(w1, view) || ws.length === 1 || w1.length >= 9))) return 0;
      var homeSrc = {}, homeCount = 0, alone = false;
      var perR = view.perReading, perSrc = view.cleanSrc, alnumOk = view.cleanAlnumOk;
      for (var ri = 0; ri < perR.length; ri++) {
        var rt = perR[ri], hr = wordHit(w1, rt);
        if (hr === 1 || hr === 'weak' || hr >= 0.5) {
          var sk = perSrc ? perSrc[ri] : ri;
          if (!homeSrc[sk]) { homeSrc[sk] = 1; homeCount++; }
          if (!alone && rt.length <= (ws.length === 1 && w1.length <= 4 ? 1 : 3) && rt.indexOf(w1) >= 0 && alnumOk[ri]) alone = true;
        }
      }
      if (!alone && homeCount < 2) return 0;
      var got1 = h1 * w1.length;
      for (var si = 0; si < ws.length; si++) {
        if (si === j1) continue;
        var sh = wordHitFast(ws[si], view);
        if (sh > 0) got1 += sh;
      }
      if (found) found.push(w1);
      return got1 / f.totalWeight;
    }
    // 2+ real words: check if adjacent real words were read concatenated without a space ("GARAGESALE", "BITTERREUNIONS").
    var joinedHit = null;
    if (f.adjPairs && f.adjPairs.length) {
      for (var ji = 0; ji < f.adjPairs.length; ji++) {
        var jp = f.adjPairs[ji], cat = jp.cat, okJ = view.tokenSet.has(cat);
        if (!okJ && cat.length >= 8) {
          for (var Lj = cat.length - 1; Lj <= cat.length + 1 && !okJ; Lj++) {
            var aj = byLen[Lj];
            if (!aj) continue;
            for (var kj = 0; kj < aj.length; kj++) if (editDist(cat, aj[kj], 1) <= 1) { okJ = true; break; }
          }
        }
        if (okJ) { (joinedHit || (joinedHit = {}))[jp.a] = 1; joinedHit[jp.b] = 1; }
      }
    }
    // 2+ real words: unless a 9+ letter real word exists (or a joined pair matched), strong requires at least one 4+ letter real word with cleanHit.
    if (!f.hasLen9Real && !joinedHit) {
      var hasClean = false, rg4 = f.realGe4;
      for (var g = 0; g < rg4.length; g++) if (cleanHitFast(rg4[g], view)) { hasClean = true; break; }
      if (!hasClean) return 0;
    }
    var hit = new Array(ws.length);
    var hitsSoFar = 0, rem = realLen, hasWeak = false, ord = f.realCheckOrder;
    for (var oi = 0; oi < realLen; oi++) {
      var idx = ord[oi], hv = (joinedHit && joinedHit[idx]) ? 1 : wordHitFast(ws[idx], view);
      hit[idx] = hv;
      rem--;
      if (hv === 'weak') { hitsSoFar++; hasWeak = true; }
      else if (hv >= 0.5) hitsSoFar++;
      if (hitsSoFar + rem < 2) return 0;
    }
    if (hasWeak) {
      var perR2 = view.perReading;
      for (var wi = 0; wi < realLen; wi++) {
        var ridx = realIdx[wi];
        if (hit[ridx] !== 'weak') continue;
        var promoted = false;
        for (var rj = 0; rj < perR2.length && !promoted; rj++) promoted = weakBacked(ws, ridx, perR2[rj]);
        hit[ridx] = promoted ? 1 : 0;
      }
    }
    // Deduplicate tokens across real words (longest first).
    var used = {}, lenOrd = f.realLenOrder;
    for (var li = 0; li < lenOrd.length; li++) {
      var i2 = lenOrd[li];
      if (!(hit[i2] >= 0.5)) continue;
      var w2 = ws[i2], cap2 = w2.length <= 5 ? 1 : w2.length <= 8 ? 2 : 3;
      var lo2 = Math.max(1, w2.length - cap2), hi2 = w2.length + cap2;
      var anyMine = false, bestFree = null, bestFreeD = 99;
      for (var L2 = lo2; L2 <= hi2; L2++) {
        var a2 = byLen[L2];
        if (!a2) continue;
        for (var k2 = 0; k2 < a2.length; k2++) {
          var tk = a2[k2], d2 = editDist(w2, tk, cap2);
          if (d2 <= cap2) {
            anyMine = true;
            if (!used[tk] && d2 < bestFreeD) { bestFreeD = d2; bestFree = tk; }
          }
        }
      }
      if (!anyMine) continue;
      if (bestFree === null) { hit[i2] = 0; continue; }
      used[bestFree] = 1;
      for (var La = bestFree.length - 1; La <= bestFree.length + 1; La++) {
        var aa = byLen[La];
        if (aa) for (var ka = 0; ka < aa.length; ka++) if (!used[aa[ka]] && oneWordTwice(aa[ka], bestFree, ws, view.perReading)) used[aa[ka]] = 1;
      }
    }
    var got = 0, strong = false, hits = 0;
    for (var ri2 = 0; ri2 < realLen; ri2++) {
      var i3 = realIdx[ri2], w3 = ws[i3], cr = hit[i3];
      if (cr >= 1 && w3.length >= 4 && ((joinedHit && joinedHit[i3]) || cleanHitFast(w3, view) || w3.length >= 9)) strong = true;
      if (cr >= 0.5) hits++;
      if (cr > 0) got += cr * w3.length;
    }
    if (!strong || hits < 2) return 0;
    for (var si2 = 0; si2 < f.stopIdx.length; si2++) {
      var i4 = f.stopIdx[si2], sh2 = wordHitFast(ws[i4], view);
      if (sh2 > 0) got += sh2;
    }
    if (found) {
      for (var fi2 = 0; fi2 < realLen; fi2++) {
        var i5 = realIdx[fi2];
        if (hit[i5] >= 0.5) found.push(ws[i5]);
      }
    }
    return got / f.totalWeight;
  }
  // Precompute normalized title tables once per (entries, show) so matchCardTextNow doesn't re-normalize 600+ titles per frame.
  var prepCache = new WeakMap();
  function prepEntries(entries, show) {
    var byShow = prepCache.get(entries);
    if (!byShow) { byShow = {}; prepCache.set(entries, byShow); }
    var sk = show || '';
    if (byShow[sk]) return byShow[sk];
    var list = [], formCount = 0;
    (entries || []).forEach(function (e) {
      if (e.number == null) return;
      var names = [e.name], ci = e.name.indexOf(': ');
      if (ci > 0 && squash(e.name.slice(ci + 2)).length >= 8) names.push(e.name.slice(ci + 2));
      var rest = show && afterShowName(e.name, show);
      if (rest) names = [rest];
      var forms = [];
      names.forEach(function (name) {
        var t = squash(name);
        if (t.length < 2) return;
        var ws = cardWordsRaw(name);
        var wsUniq = ws.filter(function (w, i, a) { return a.indexOf(w) === i; });
        var realIdx = [], stopIdx = [], realGe4 = [], hasLen9Real = false, totalWeight = 0;
        for (var i = 0; i < wsUniq.length; i++) {
          var w = wsUniq[i];
          if (CARD_STOP[w]) { stopIdx.push(i); totalWeight += 1; }
          else {
            realIdx.push(i);
            totalWeight += w.length;
            if (w.length >= 4) realGe4.push(w);
            if (w.length >= 9) hasLen9Real = true;
          }
        }
        // Adjacent real words (both >= 4 chars) that OCR can fuse without a space ("GARAGESALE").
        var adjPairs = [];
        for (var ai = 0; ai + 1 < ws.length; ai++) {
          var wa = ws[ai], wb = ws[ai + 1];
          if (wa.length >= 4 && wb.length >= 4 && !CARD_STOP[wa] && !CARD_STOP[wb] && wa !== wb) {
            adjPairs.push({ a: wsUniq.indexOf(wa), b: wsUniq.indexOf(wb), cat: wa + wb });
          }
        }
        var everydaySingle = realIdx.length > 0 && realIdx.every(function (idx) { return !!CARD_EVERYDAY[wsUniq[idx]]; });
        // Check cheap short/everyday words before 6+ letter words (which may run fuzzyFind on blob).
        var realCheckOrder = realIdx.slice().sort(function (x, y) {
          var wx = wsUniq[x], wy = wsUniq[y];
          var cx = wx.length <= 5 || CARD_EVERYDAY[wx] ? 0 : 1;
          var cy = wy.length <= 5 || CARD_EVERYDAY[wy] ? 0 : 1;
          return cx - cy || wx.length - wy.length;
        });
        var realLenOrder = realIdx.slice().sort(function (x, y) { return wsUniq[y].length - wsUniq[x].length; });
        var oneWord = ws.filter(function (w) { return w.length >= 2 && (!CARD_STOP[w] || CARD_SHORT[w]); }).length <= 1;
        forms.push({
          fid: formCount++,
          name: name, t: t, tc: codes(t), ws: ws, wsUniq: wsUniq, realIdx: realIdx, stopIdx: stopIdx,
          realGe4: realGe4, hasLen9Real: hasLen9Real, everydaySingle: everydaySingle, totalWeight: totalWeight,
          adjPairs: adjPairs.length ? adjPairs : null,
          realCheckOrder: realCheckOrder, realLenOrder: realLenOrder,
          oneWord: oneWord, maxShort: t.length + Math.max(2, Math.round(t.length * 0.3)), ffCache: new Map()
        });
      });
      var eSq = squash(e.name);
      if (forms.length) list.push({ e: e, eSq: eSq, eSqLen: eSq.length, eWords: cardWordsRaw(e.name), forms: forms });
    });
    list.formCount = formCount;
    list.xHits = new Map();
    byShow[sk] = list;
    return list;
  }
  // For one squashed reading string `x`, find every form in `prepped` with sub >= 0.7 (memoised per prepped list).
  function getXHits(prepped, x) {
    var rec = prepped.xHits.get(x);
    if (rec !== undefined) return rec;
    var multi = null, single = null;
    for (var pi = 0; pi < prepped.length; pi++) {
      var forms = prepped[pi].forms;
      for (var fi = 0; fi < forms.length; fi++) {
        var f = forms[fi];
        if (f.oneWord && x.length > f.maxShort) continue;
        // Very short titles (2-3 chars, e.g. "13", "Ugh") only match via exact standalone wordScoreFast or whole-reading equality,
        // never as a loose substring inside a longer reading ("episode130" or "laugh").
        var tLen = f.t.length;
        var sc;
        if (tLen <= 3) {
          sc = x === f.t ? 1 : 0;
        } else {
          var d = fuzzyFindCodes(f.tc, x);
          sc = tLen <= 5 && d > 0 ? 0 : 1 - d / tLen;
        }
        if (sc >= 0.7) {
          var item = { fid: f.fid, sc: sc };
          if (f.oneWord) (single || (single = [])).push(item);
          else (multi || (multi = [])).push(item);
        }
      }
    }
    rec = { multi: multi, single: single };
    if (prepped.xHits.size > 20000) prepped.xHits.clear();
    prepped.xHits.set(x, rec);
    return rec;
  }
  function matchCardTextNow(texts, entries, near, show, nt) {
    var raw = Array.isArray(texts) ? texts : [texts];
    // If multiple readings of this frame contain an opening credit line ("Story By Jim Bernstein & Jon Colton Barry"),
    // collect the crew words from those credit lines so garbled readings of the same credit line in other variants
    // (where "Story By" itself was misread) don't turn a writer's surname ("Barry" -> "porry"/"perey") into a title.
    var creditHits = 0, creditBag = [];
    raw.forEach(function (x) {
      var ms = String(x || '').match(CREDIT_LINE);
      if (ms) {
        creditHits++;
        ms.forEach(function (m) {
          var names = m.replace(/^.*?\bb[yv]\b/i, '');
          cardWords(names).forEach(function (w) { if (w.length >= 4 && !CARD_STOP[w] && creditBag.indexOf(w) < 0) creditBag.push(w); });
        });
      }
    });
    var all = raw.map(dropCredits), allSrc = raw.map(function (_, i) { return i; });
    all.slice().forEach(function (x, i) { var lt = letterized(x); if (lt) { all.push(lt); allSrc.push(i); } });
    if (creditHits >= 2 && creditBag.length) {
      // Strip readings that are mostly the same garbled credit names (even when "By" was misread).
      var frameNt = nt ? Object.assign({}, nt) : {};
      all.forEach(function (x) {
        cardWords(x).forEach(function (w) {
          if (w.length >= 4 && creditBag.some(function (cw) { return Math.abs(cw.length - w.length) <= 1 && editDist(cw, w, 1) <= 1; })) frameNt[w] = 1;
        });
      });
      nt = frameNt;
    }
    // A title card reads as a few words. A busy picture reads as a long jumble, and the more
    // jumble there is, the easier it is for a title to "appear" by chance. So long readings only
    // count for long words read exactly; the looser comparisons use the short readings.
    // (Judged on all it read: leaving the show's usual words out mustn't make a jumble pass for a clean reading.)
    var noisy = all.map(function (x) { return cardWordsRaw(x).length > 14; });
    var readAs = function (own) {
      var some = nt ? all.map(function (x) { return dropUsual(x, nt, own); }) : all;
      var clean = [], cleanSrc = [], cleanAlnumOk = [];
      for (var ci2 = 0; ci2 < some.length; ci2++) if (!noisy[ci2]) {
        var rraw = some[ci2];
        clean.push(rraw); cleanSrc.push(allSrc[ci2]);
        if (!rraw) cleanAlnumOk.push(true);
        else {
          var nonSp = rraw.replace(/\s+/g, '').length, alnum = rraw.replace(/[^a-z0-9]/gi, '').length;
          cleanAlnumOk.push(cardWordsRaw(rraw).length <= 3 && (!nonSp || alnum >= nonSp * 0.65));
        }
      }
      var sRaw = clean.map(squash), s = [], seenS = {}, shortS = [], seenShort = {};
      for (var si3 = 0; si3 < sRaw.length; si3++) {
        var sv = sRaw[si3];
        if (sv.length >= 3 && !seenS[sv]) { seenS[sv] = 1; s.push(sv); }
        if (sv.length >= 2 && cardWordsRaw(clean[si3]).length <= 3 && !seenShort[sv]) { seenShort[sv] = 1; shortS.push(sv); }
      }
      var tokens = [], seenTok = {};
      var perReading = clean.map(function (x) { return cardWordsRaw(x).filter(function (w) { return w.length >= 2; }); });
      perReading.forEach(function (ws) { ws.forEach(function (w) { if (!seenTok[w]) { seenTok[w] = 1; tokens.push(w); } }); });
      some.filter(function (x, i) { return noisy[i]; }).forEach(function (x) { cardWordsRaw(x).forEach(function (w) { if (w.length >= 6 && !seenTok[w]) { seenTok[w] = 1; tokens.push(w); } }); });
      var tokenSet = new Set(tokens), tokensByLen = {};
      for (var ti2 = 0; ti2 < tokens.length; ti2++) {
        var tk2 = tokens[ti2], tl2 = tk2.length;
        (tokensByLen[tl2] || (tokensByLen[tl2] = [])).push(tk2);
      }
      return {
        clean: clean, cleanSrc: cleanSrc, cleanAlnumOk: cleanAlnumOk, s: s, shortS: shortS,
        tokens: tokens, tokenSet: tokenSet, tokensByLen: tokensByLen, perReading: perReading,
        blob: s.join(' '), whCache: new Map(), chCache: new Map()
      };
    };
    // Most titles have none of the show's usual words: they share one reading; the few that do get their own.
    var views = { '': readAs({}) };
    if (!nt && !views[''].s.length && !views[''].tokens.length) return null;
    var nearSet = near && near.length ? new Set(near) : null;
    var prepped = prepEntries(entries || [], show);
    var scored = [];
    var defaultView = views[''];
    // Pre-aggregate sparse sub >= 0.7 hits per form for a view (avoids scanning every form × every reading string).
    var getSubMap = function (view) {
      if (view.subMap !== undefined) return view.subMap;
      var m = new Map();
      var sArr = view.s, shArr = view.shortS;
      for (var si = 0; si < sArr.length; si++) {
        var x = sArr[si], hits = getXHits(prepped, x).multi;
        if (!hits) continue;
        for (var hi = 0; hi < hits.length; hi++) {
          var it = hits[hi], prev = m.get(it.fid);
          if (!prev || it.sc > prev.sc) m.set(it.fid, { sc: it.sc, len: x.length, from: x });
        }
      }
      for (var si2 = 0; si2 < shArr.length; si2++) {
        var x2 = shArr[si2], hits2 = getXHits(prepped, x2).single;
        if (!hits2) continue;
        for (var hi2 = 0; hi2 < hits2.length; hi2++) {
          var it2 = hits2[hi2], prev2 = m.get(it2.fid);
          if (!prev2 || it2.sc > prev2.sc) m.set(it2.fid, { sc: it2.sc, len: x2.length, from: x2 });
        }
      }
      view.subMap = m;
      return m;
    };
    var defaultSubMap = getSubMap(defaultView);
    for (var pi = 0; pi < prepped.length; pi++) {
      var pe = prepped[pi], e = pe.e;
      var view = defaultView, subMap = defaultSubMap, hasUsual = false, its = null;
      if (nt) {
        var ews = pe.eWords;
        for (var ui = 0; ui < ews.length; ui++) {
          if (nt[ews[ui]]) {
            if (!its) its = {};
            its[ews[ui]] = 1;
            hasUsual = true;
          }
        }
        if (hasUsual) {
          var vKey = '';
          for (var ui2 = 0; ui2 < ews.length; ui2++) if (its[ews[ui2]]) vKey = vKey ? vKey + ' ' + ews[ui2] : ews[ui2];
          view = views[vKey] || (views[vKey] = readAs(its));
          subMap = getSubMap(view);
        }
      }
      var clean = view.clean, s = view.s, shortS = view.shortS, tokens = view.tokens, blob = view.blob;
      var nearOne = !!(nearSet && nearSet.has(e));
      var top1 = null;
      for (var fi = 0; fi < pe.forms.length; fi++) {
        var f = pe.forms[fi], name = f.name, t = f.t, tc = f.tc, tLen = t.length;
        // Letters in a row, spaces ignored: only trusted when it's a near-perfect fit (long garbage can
        // otherwise look like a long title), else the word-by-word score decides.
        var sub = 0, subIn = 0, subFrom = null;
        if (nearOne) {
          var poolS = f.oneWord ? shortS : s;
          var ffCache = f.ffCache, oneW = f.oneWord, maxSh = f.maxShort;
          for (var si = 0; si < poolS.length; si++) {
            var x = poolS[si];
            if (oneW && x.length > maxSh) continue;
            var sc;
            if (tLen <= 3) {
              sc = x === t ? 1 : 0;
            } else {
              var d = ffCache.get(x);
              if (d === undefined) {
                d = fuzzyFindCodes(tc, x);
                if (ffCache.size > 12000) ffCache.clear();
                ffCache.set(x, d);
              }
              sc = 1 - d / tLen;
              if (tLen <= 5 && d > 0) sc = 0; // short titles ("Suds", "Texas") must be exact
            }
            if (sc > sub) { sub = sc; subIn = x.length; subFrom = x; }
          }
        } else {
          var sh = subMap.get(f.fid);
          if (sh) { sub = sh.sc; subIn = sh.len; subFrom = sh.from; }
        }
        // Titles near where this file should be are a small, likely pool: there the letters-in-a-row
        // score counts as before. Anywhere else the words themselves have to show up.
        var seenWords = null;
        var ws = wordScoreFast(f, view, null);
        // Two weaker signs together: some words show up, and the whole title is close letter for
        // letter ("MeR mid WAN BaRanclEboy TV" ≈ "Mermaid Man and Barnacle Boy IV").
        // Very short titles (2-3 chars, e.g. "13", "Ugh") must pass the strict exact-token wordScoreFast bar,
        // never a lone noisy substring hit.
        var best = tLen <= 3 ? ws : Math.max(sub >= 0.8 || nearOne || (ws > 0 && sub >= 0.7) ? sub : 0, ws);
        if (best <= 0) continue;
        // A title with one of the show's usual words in it ("Bee Story", where every video reads "Story By …") keeps that
        // word, but is only that title when more of it is read too: another of its words, or all of it letter for letter.
        // Else the credit that no longer passes for "Imperfect Storm" would pass for "Bee Story".
        if (hasUsual && sub < 0.8 && f.ws.some(function (w) { return its[w]; })) {
          var others = f.ws.filter(function (w) { return !CARD_STOP[w] && !its[w]; });
          if (!others.some(function (w) { return !!wordHitFast(w, view); })) best = 0;
        }
        if (best <= 0) continue;
        seenWords = [];
        if (ws > 0) wordScoreFast(f, view, seenWords);
        // (subIn: how long the reading was that the title's letters were found in, for the check below.)
        if (!top1 || best > top1.score) top1 = { entry: e, eSq: pe.eSq, eSqLen: pe.eSqLen, eWords: pe.eWords, score: best, ws: ws, scattered: subIn > tLen * 1.25, tokens: tokens, words: seenWords, s: s, blob: blob, clean: clean, judged: name, from: subFrom };
      }
      if (top1) scored.push(top1);
    }
    scored.sort(function (a, b) { return b.score - a.score || b.eSqLen - a.eSqLen; });
    var top = scored[0], next = scored[1];
    if (!top) return null;
    // A title inside a longer one ("Unfair Science Fair" in "Unfair Science Fair Redux (Another Story)"): when words
    // only the longer one has were read ("Redux"), and it fits about as well, it's the longer one.
    var longer = scored.filter(function (o) {
      return o !== top && o.score >= top.score - 0.15 && o.eSq.indexOf(top.eSq) >= 0 &&
        o.words.some(function (w) { return top.eWords.indexOf(w) < 0; });
    })[0];
    if (longer) { top = longer; next = scored.filter(function (o) { return o !== longer; })[0]; }
    // "Mermaid Man and Barnacle Boy" vs "... II": same words; prefer the one the text fits best,
    // but don't call it a win if a different title is about as good.
    var rival = next && top.eSq.indexOf(next.eSq) < 0 && next.eSq.indexOf(top.eSq) < 0 ? next : scored.filter(function (o) {
      return o !== top && top.eSq.indexOf(o.eSq) < 0 && o.eSq.indexOf(top.eSq) < 0;
    })[0];
    // Titles near where this file should be (by its number) need less; anywhere else, more.
    var isNear = near && near.indexOf(top.entry) >= 0;
    // (How long the part of the title that was judged is: "Phineas and Ferb Get Busted" is judged by "Get Busted" alone, a
    // short title, which a credits jumble near it, "Segey Bu Sayler", was 0.61 like.)
    var judged = squash(top.judged || top.entry.name);
    var long = judged.length >= 10;
    var need = isNear ? (long ? 0.5 : 0.62) : (long ? 0.6 : 0.7);
    var margin = isNear ? 0.08 : 0.15;
    // Only a loose letter-for-letter likeness, and not one of the title's words seen: needs more
    // ("ae So ZENON ~¥) 0) TC" is not "As Seen on TV").
    if (!top.ws && isNear) need = Math.max(need, 0.6);
    // A short title with none of its words read, its letters scattered through a longer smudge ("pd i to ps TY A rs" is
    // 0.67 like "Flop Starz"; "& 4 rg Jig A; ESLER we NL" is 0.64 like "Got Game?"), is chance: the likeness has to be
    // clearer. (A short rough reading that's little more than the title, "P a kto" for "Plankton!", is another matter.)
    if (!top.ws && top.scattered && judged.length <= 12) need = Math.max(need, 0.7);
    // ...and one found only by running the end of one word into the next ("amine) Wigs" holds "newigs", one letter from
    // "New Digs") is chance too: a short title has to be there nearly letter for letter, starting where a word starts.
    if (!top.ws && top.scattered && judged.length < 10 && !startsAWord(top.judged || top.entry.name, top.clean)) return null;
    // ...and a short title none of whose words were read, read only roughly, needs a word read that begins as it does: a
    // rough reading still starts right ("P a kto" for "Plankton!"), a jumble seldom does ("1% rE wr Pgs" is 0.64 like
    // "New Digs", a frame after a fade on Fungus Among Us's card).
    // (The reading its letters were found in: another reading of the frame with a word that happens to begin so doesn't count.
    // One word read as long as the title and mostly like it is a reading of it, first letter wrong or not: "CARNORM" is
    // Earworm's card.)
    var fromIt = (top.clean || []).filter(function (x) { return top.from && squash(x) === top.from; });
    var oneWordOf = fromIt.some(function (x) { return cardWords(x).length === 1 && Math.abs(squash(x).length - judged.length) <= 1; }) && top.score >= 0.7;
    // A zero-word loose match (< 0.72) from pure symbol soup (< 65% alphanumeric and no 4+ letter word,
    // e.g. "boo. tr — T— Zr ——— a —" looking 60% like "Boat Smarts") is noise, not a title card.
    if (!top.ws && !oneWordOf && top.score < 0.72 && fromIt.length && fromIt.every(function (x) {
      var nonSp = x.replace(/\s+/g, '').length, alnum = x.replace(/[^a-z0-9]/gi, '').length;
      return !/[A-Za-z]{4,}/.test(x) && nonSp > 0 && alnum < nonSp * 0.65;
    })) return null;
    if (!top.ws && !oneWordOf && judged.length < 10 && top.score < CLEAR_READ && !(fromIt.length ? fromIt : top.clean || []).some(function (x) {
      return cardWords(letterized(x) || x).concat(cardWords(x)).some(function (w) { return w.charAt(0) === judged.charAt(0); });
    })) return null;
    // A loose near-match with none of its words read (score < 0.65) where not even the first real word's starting
    // letter appears in the reading ("i bye NANCY NF Z" is 0.60 like "House Fancy"; "Patchy the Pirate Presents" is
    // 0.61 like "The Inmates of Summer") is chance — unless a long word of the title was read cleanly ("PiNeApple").
    var realWords = cardWords(top.judged || top.entry.name).filter(function (w) { return !CARD_STOP[w]; });
    var firstReal = realWords[0] || judged;
    var hasLongHit = realWords.some(function (w) { return w.length >= 6 && cleanHit(w, top.tokens || []); });
    if (!top.ws && !oneWordOf && !hasLongHit && top.score < 0.65 && !(fromIt.length ? fromIt : top.clean || []).some(function (x) {
      return cardWords(letterized(x) || x).concat(cardWords(x)).some(function (w) { return w.charAt(0) === firstReal.charAt(0); });
    })) return null;
    // ...and a title made of only a few different letters, repeated ("Choo Choo": c, h, o), all the more: those
    // turn up in any jumble ("oo… Coup… hg oot" is 0.63 like it). Without one of its words read, it has to be
    // close letter for letter.
    var letters = {}; squash(top.entry.name).split('').forEach(function (c) { letters[c] = 1; });
    if (!top.ws && Object.keys(letters).length <= 5) need = Math.max(need, 0.8);
    if (top.score < need) return null;
    // A title's words that many of the show's titles share ("Krusty" is in 14 SpongeBob titles, "Bikini Bottom" in 16)
    // are also on screen all the time (the Krusty Krab's sign). A rough reading has to show the word that tells this
    // title apart: "THE KRYST;- RAB" (the sign) looks like "The Krusty Plate" letter for letter, but has no "Plate".
    if (top.score < CLEAR_READ && !rarestRead(top, entries)) return null;
    // Reading only everyday words ("HAPPY BIRTHDAY" on a banner) isn't enough for a longer title that has a
    // distinctive word still unread ("Happy Birthday, Isabella").
    if (top.ws && top.score < CLEAR_READ && top.words.length && top.words.every(function (w) { return !!CARD_EVERYDAY[w]; })) {
      if (cardWords(top.judged || top.entry.name).some(function (w) { return !CARD_STOP[w] && !CARD_EVERYDAY[w]; })) return null;
    }
    // A title of only short words ("Pat No Pay") turns up by chance inside a jumble ("… [ pan Pay 4 row …" on Patchy the
    // Pirate's opening): it counts only read in a short reading that's little more than the title, every word in it.
    if (!shortTitleRead(top)) return null;
    // A rival whose every word read is also one of this title's, with more of this title's words read besides ("Bee
    // Story" from "Story", next to "...Science Fair Redux (Another Story)"), is no real alternative.
    if (rival && rival.words.length && top.words.length >= rival.words.length + 2 && rival.words.every(function (w) { return top.words.indexOf(w) >= 0; })) rival = null;
    // ...nor is one that only looks alike letter for letter, none of its words read, next to a title with three or more
    // of its words read ("Bee Story" in "...(Another Story)").
    if (rival && !rival.ws && top.words.length >= 3) rival = null;
    if (rival && top.score - rival.score < margin && top.score < 0.9) return null;
    // Another title shares most of the words ("The Battle of Bikini Bottom", "The Curse of Bikini Bottom"): the
    // word that tells them apart has to be read cleanly, not just guessed from a near miss ("BetTo").
    // (A near-only letter rival with zero words read, e.g. "The Krusty Plate" against a clear "The Krusty Sponge", isn't one.)
    if (rival && rival.score >= 0.5 && (rival.ws > 0 || top.score < CLEAR_READ)) {
      var theirs = cardWords(rival.entry.name), own = cardWords(top.entry.name).filter(function (w) { return !CARD_STOP[w] && theirs.indexOf(w) < 0; });
      if (own.length && own.length < cardWords(top.entry.name).filter(function (w) { return !CARD_STOP[w]; }).length &&
        !own.some(function (w) { return cleanHit(w, top.tokens); })) return null;
    }
    // A title that's the start of a longer one ("Unfair Science Fair", "Unfair Science Fair Redux (Another Story)"): the
    // rest may just not have been read yet (the scanner then looks again a moment later).
    var tq = top.eSq, longerE = null;
    for (var li2 = 0; li2 < prepped.length; li2++) {
      var pe2 = prepped[li2];
      if (pe2.e !== top.entry && pe2.eSqLen > tq.length + 3 && pe2.eSq.indexOf(tq) === 0) { longerE = pe2.e; break; }
    }
    return { entry: top.entry, score: Math.round(top.score * 100) / 100, longer: longerE,
      // How far ahead of the next-best title it is, and how many of its words were read.
      lead: Math.round((top.score - (rival ? rival.score : 0)) * 100) / 100, words: top.words.length };
  }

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
    var idTag = /^(tmdb|tvdb)-\d{1,9}$/.test(match.idTag || '') ? ' {' + match.idTag + '}' : '';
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
      folder: ['TV Shows', show + idTag, season === 0 ? 'Specials' : 'Season ' + pad2(season)],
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
