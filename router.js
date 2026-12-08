/* Scout Notes — note router.
 * Turns one spoken utterance into: which player(s) it is about, tags, tone, or a command.
 * Rule-based and offline on purpose (no API key, no cost). Works in the browser and in Node for tests.
 */
(function (root) {
  'use strict';

  var ONES = { zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19 };
  var TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  // Speech engines often hear these instead of the number.
  var SOUNDALIKE = { won: 1, to: null, too: 2, for: null, fore: 4, ate: 8 };

  var NUMBER_PREFIX = { number: 1, no: 1, num: 1, jersey: 1 };
  var FILLER = { ok: 1, okay: 1, so: 1, and: 1, now: 1, um: 1, uh: 1, alright: 1, also: 1, then: 1, the: 1, oh: 1 };
  var STOP_AFTER_NUMBER = /^(yards?|yard|seconds?|minutes?|goals?|assists?|saves?|shots?|times?|feet|ft|percent|of|on|v|vs|versus|nothing|zip)$/;
  var GENERIC_TEAM_WORDS = { lacrosse: 1, lax: 1, club: 1, team: 1, the: 1, boys: 1, girls: 1, select: 1, elite: 1,
    blue: 0, white: 0, black: 0, red: 0 }; // colors stay usable as aliases
  var POSITION = /^(a|att|attack|attackman|m|mid|middie|midfield|midfielder|d|def|defense|defenseman|g|goalie|gk|lsm|fo|fogo|ssdm|lsm\/d|a\/m|m\/d)$/i;

  var TAGS = [
    ['Dodging', /\b(dodg\w*|split\w*|roll(ed|s)? back|question mark|face dodge|swim|bull dodge|beat (his|her|the) (man|defender|guy|girl)|turn(ed|s)? the corner|sweep\w*|hesi\w*|change of direction)\b/],
    ['Shooting', /\b(shot|shoot\w*|scor\w*|goal|finish\w*|rip(ped|s)?|top cheddar|low to high|high to low|sniper|bar down|five hole|bur(y|ies|ied)|snip\w*|rocket|on cage|on goal)\b/],
    ['Feeding', /\b(feed\w*|fed|assist\w*|pass\w*|dish\w*|hit (him|her) (in stride)?|skip pass|vision)\b/],
    ['Ground balls', /\b(ground ?balls?|gbs?|scoop\w*|loose ball)\b/],
    ['Faceoffs', /\b(face ?offs?|fogo|clamp\w*|draw control|draws?)\b/],
    ['Defense', /\b(slid\w*|slide|on ball|takeaway|take away|check(ed|s)?|lift check|poke|caus\w* (a )?turnover|footwork|approach|recover\w*|lock(ed)? (him|her) down|shut down)\b/],
    ['Goalie', /\b(saves?|saved|goalie|keeper|big stop|outlet pass|in the cage|tracked the ball)\b/],
    ['Transition', /\b(transition|fast ?break|clear(ed|s|ing)?|ride|rides|riding|push(ed)? (it|the ball)|up ?field)\b/],
    ['Stick skills', /\b(stick ?skills?|off(-| )hand|weak ?hand|left hand|right hand|both hands|soft hands|cradl\w*|catch\w*|dropp\w*|clean (catch|stick))\b/],
    ['Athleticism', /\b(speed|fast|quick\w*|athlet\w*|explosive|strong|strength|size|big body|first step|burst|agil\w*)\b/],
    ['Lax IQ', /\b(iq|smart|reads?|read the|vision|decision\w*|patient|poise\w*|composed|awareness|off ball|off-ball|cut(s|ting)?)\b/],
    ['Effort', /\b(hustl\w*|effort|motor|compet\w*|never quits|works? hard|gritty|grit|lazy|jog\w*|dogg\w*)\b/],
    ['Leadership', /\b(lead\w*|talk\w*|communicat\w*|vocal|captain|organiz\w*|calls? out)\b/]
  ];
  var POSITIVE = /\b(great|nice|good|excellent|elite|strong|beautiful|sweet|impressive|smart|clean|quick|fast|love|loved|solid|unreal|awesome|filthy|dime|perfect|big time|wow|stud|real deal|legit|confident)\b/g;
  var NEGATIVE = /\b(bad|poor|weak|slow|late|lazy|missed|miss(es)?|dropped|drops|turnover|turned it over|beat|burned|sloppy|forced|rushed|struggl\w*|careless|out of position|jogg\w*|doesn'?t|didn'?t|can'?t|not great|needs work)\b/g;

  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/#\s*(\d)/g, 'number $1')
      .replace(/\bno\.\s*(\d)/g, 'number $1')
      .replace(/(\d)(st|nd|rd|th)\b/g, '$1 $2')
      .replace(/-/g, ' ')
      .replace(/[^a-z0-9' ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Reads a jersey number starting at tokens[i]. Returns {value, len} or null.
  function readNumber(tokens, i, allowSoundalike) {
    var t = tokens[i];
    if (t === undefined) return null;
    if (/^\d{1,2}$/.test(t)) return { value: parseInt(t, 10), len: 1 };
    if (/^0\d$/.test(t)) return { value: parseInt(t, 10), len: 1 };
    if (TENS.hasOwnProperty(t)) {
      var n = tokens[i + 1];
      if (n && ONES.hasOwnProperty(n) && ONES[n] > 0 && ONES[n] < 10) return { value: TENS[t] + ONES[n], len: 2 };
      return { value: TENS[t], len: 1 };
    }
    if (ONES.hasOwnProperty(t) && t !== 'oh') {
      // "one two" style digit-by-digit: "two three" -> 23
      var n2 = tokens[i + 1];
      if (n2 && ONES.hasOwnProperty(n2) && ONES[t] < 10 && ONES[n2] < 10 && ONES[t] > 0) {
        return { value: ONES[t] * 10 + ONES[n2], len: 2 };
      }
      return { value: ONES[t], len: 1 };
    }
    if (allowSoundalike && SOUNDALIKE[t] != null) return { value: SOUNDALIKE[t], len: 1 };
    return null;
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    var m = a.length, n = b.length, prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++) {
      cur = [i];
      for (j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  function nameMatches(token, name) {
    if (!name || name.length < 3) return false;
    if (token === name) return true;
    if (name.length >= 5 && token.length >= 4 && Math.abs(token.length - name.length) <= 1) {
      return levenshtein(token, name) <= 1;
    }
    return false;
  }

  function teamAliases(team) {
    var words = [];
    String(team.aliases || '').toLowerCase().split(/[,;/]+/).forEach(function (w) {
      w = normalize(w);
      if (w) words.push(w);
    });
    // Spoken names given: use only those, so words like "true" or "national" in a team name
    // don't hijack ordinary speech. None given: fall back to the distinctive words of the name.
    if (words.length) return words;
    String(team.name || '').toLowerCase().split(/[^a-z0-9]+/).forEach(function (w) {
      if (w.length > 2 && !GENERIC_TEAM_WORDS[w] && !/^\d+$/.test(w)) words.push(w);
    });
    return words;
  }

  // Finds team mentions. Returns array of {teamId, start, len}.
  function findTeams(tokens, teams) {
    var out = [];
    teams.forEach(function (team) {
      teamAliases(team).forEach(function (alias) {
        var parts = alias.split(' ');
        for (var i = 0; i + parts.length <= tokens.length; i++) {
          var ok = true;
          for (var k = 0; k < parts.length; k++) if (tokens[i + k] !== parts[k]) { ok = false; break; }
          if (ok) out.push({ teamId: team.id, start: i, len: parts.length });
        }
      });
    });
    return out.sort(function (a, b) { return a.start - b.start; });
  }

  function isFillerPrefix(tokens, i) {
    for (var k = 0; k < i; k++) if (!FILLER[tokens[k]]) return false;
    return true;
  }

  // Finds jersey references. Returns array of {number, teamId|null, start, end, explicit}.
  function findNumberRefs(tokens, teamHits) {
    var refs = [];
    var teamAt = {};
    var inTeam = {};
    teamHits.forEach(function (h) {
      teamAt[h.start + h.len] = h; teamAt['end' + h.start] = h;
      for (var k = 0; k < h.len; k++) inTeam[h.start + k] = 1;
    });
    for (var i = 0; i < tokens.length; i++) {
      if (inTeam[i]) continue;
      var prev = tokens[i - 1];
      var afterPrefix = prev && NUMBER_PREFIX[prev];
      var afterTeam = teamAt[i];
      var num = readNumber(tokens, i, afterPrefix || !!afterTeam);
      if (!num) continue;
      var next = tokens[i + num.len];
      if (next && STOP_AFTER_NUMBER.test(next) && !afterPrefix) continue;
      if (prev && /^(quarter|q|period|half|rating|rate|rated|grade|graded)$/.test(prev)) continue;
      var teamId = null, start = i, explicit = false;
      if (afterTeam) {
        teamId = afterTeam.teamId; start = afterTeam.start; explicit = true;
        // "blue number 12": prefix sits between team and number
      } else if (afterPrefix) {
        explicit = true; start = i - 1;
        var tp = teamAt[i - 1];
        if (tp) { teamId = tp.teamId; start = tp.start; }
      } else if (isFillerPrefix(tokens, i)) {
        // bare number to open an utterance: "12 with a nice dodge"
        explicit = false;
      } else {
        continue;
      }
      if (!teamId) {
        // team said right after the number: "23 white", "23 for white", "23 from blue"
        var j = i + num.len;
        var tAfter = teamAt['end' + j] || (/^(for|from|on|of)$/.test(tokens[j] || '') && teamAt['end' + (j + 1)]);
        if (tAfter) { teamId = tAfter.teamId; explicit = true; }
      }
      if (num.value > 99) continue;
      refs.push({ number: num.value, teamId: teamId, start: start, end: i + num.len, explicit: explicit });
      i += num.len - 1;
    }
    return refs;
  }

  function findNameRefs(tokens, players, teamHits) {
    var refs = [], skip = {};
    // a word used as a team name ("green") must not also match a player's name ("Greene")
    (teamHits || []).forEach(function (h) { for (var k = 0; k < h.len; k++) skip[h.start + k] = 1; });
    players.forEach(function (p) {
      var last = String(p.last || '').toLowerCase();
      var first = String(p.first || '').toLowerCase();
      for (var i = 0; i < tokens.length; i++) {
        if (skip[i]) continue;
        if (nameMatches(tokens[i], last)) refs.push({ playerId: p.id, start: i, strength: 2 });
        else if (nameMatches(tokens[i], first)) refs.push({ playerId: p.id, start: i, strength: 1, firstOnly: true });
      }
    });
    // A first name shared by several players is ambiguous: drop it.
    var firstCounts = {};
    refs.forEach(function (r) { if (r.firstOnly) firstCounts[r.start] = (firstCounts[r.start] || 0) + 1; });
    return refs.filter(function (r) { return !r.firstOnly || firstCounts[r.start] === 1; });
  }

  function detectCommand(t) {
    var m;
    if (/^(scratch that|undo( that)?|delete (that|last( note)?)|never mind|nevermind|strike that)$/.test(t)) return { type: 'undo' };
    if (/^(star|flag|highlight|mark) (that|it|him|her|this|last( note)?)$/.test(t)) return { type: 'star' };
    m = t.match(/^(?:start (?:of )?)?(?:the )?(first|second|third|fourth|1 ?st|2 ?nd|3 ?rd|4 ?th|1|2|3|4) (quarter|half)$/) ||
        t.match(/^(quarter|q|period) (1|2|3|4|one|two|three|four)$/);
    if (m) {
      var map = { first: 1, '1 st': 1, '1st': 1, '1': 1, one: 1, second: 2, '2 nd': 2, '2nd': 2, '2': 2, two: 2,
        third: 3, '3 rd': 3, '3rd': 3, '3': 3, three: 3, fourth: 4, '4 th': 4, '4th': 4, '4': 4, four: 4 };
      if (m[2] === 'quarter' || m[2] === 'half') return { type: 'period', value: (m[2] === 'half' ? 'H' : 'Q') + map[m[1]] };
      return { type: 'period', value: 'Q' + map[m[2]] };
    }
    if (/^(halftime|half time)$/.test(t)) return { type: 'period', value: 'Half' };
    if (/^(overtime|ot|sudden victory)$/.test(t)) return { type: 'period', value: 'OT' };
    if (/^(warm ?ups?|pregame|pre game)$/.test(t)) return { type: 'period', value: 'Warmups' };
    return null;
  }

  function findRating(t) {
    var m = t.match(/\b(?:rating|rate|rated|grade|graded|give (?:him|her|them) an?)\s+(?:a |an |is )?(\d|one|two|three|four|five)\b(?:\s*(?:out of|of)\s*(?:5|five))?/);
    if (!m) return null;
    var words = { one: 1, two: 2, three: 3, four: 4, five: 5 };
    var v = words[m[1]] || parseInt(m[1], 10);
    return v >= 1 && v <= 5 ? v : null;
  }

  function findTags(t) {
    var tags = [];
    TAGS.forEach(function (pair) { if (pair[1].test(t)) tags.push(pair[0]); });
    return tags;
  }

  // Phrases where a "negative" word is actually good for the player being described.
  var GOOD_PHRASES = /\b(caus\w*|forc\w*|creat\w*|generat\w*) (a |another |two |the )?turnovers?\b|\bbeat (his|her|the|a) (man|defender|guy|girl|kid|goalie)\b|\bdidn'?t (quit|stop|give up|back down)\b|\bnever (quits|stops|gives up)\b|\bnot (bad|afraid)\b/g;
  function tone(t) {
    var good = (t.match(GOOD_PHRASES) || []).length;
    t = t.replace(GOOD_PHRASES, ' ');
    var pos = (t.match(POSITIVE) || []).length + good;
    var neg = (t.match(NEGATIVE) || []).length;
    if (pos > neg) return 'plus';
    if (neg > pos) return 'minus';
    return 'neutral';
  }

  /**
   * route(text, state)
   * state: { teams:[{id,name,aliases}], players:[{id,teamId,number,first,last}], lastPlayerId, lastTeamId }
   * returns { command } or a note plan:
   *   { text, playerIds:[...], newPlayers:[{teamId, number}], teamId, matchedBy, confidence, tags, tone, rating }
   */
  function route(text, state) {
    var t = normalize(text);
    if (!t) return null;
    var cmd = detectCommand(t);
    if (cmd) return { command: cmd, text: text };

    var teams = state.teams || [];
    var players = state.players || [];
    var tokens = t.split(' ');
    var teamHits = findTeams(tokens, teams);
    var numRefs = findNumberRefs(tokens, teamHits);
    var nameRefs = findNameRefs(tokens, players, teamHits);

    var hits = []; // {start, playerId?, newPlayer?, by, strong}
    numRefs.forEach(function (r) {
      var teamId = r.teamId;
      var candidates = players.filter(function (p) {
        return Number(p.number) === r.number && (!teamId || p.teamId === teamId);
      });
      if (!teamId && candidates.length > 1) {
        var pref = candidates.filter(function (p) { return p.teamId === state.lastTeamId; });
        if (pref.length === 1) candidates = pref;
      }
      if (candidates.length === 1) {
        hits.push({ start: r.start, playerId: candidates[0].id, by: teamId ? 'team + number' : 'number', strong: r.explicit || !!teamId });
      } else if (candidates.length === 0) {
        var tId = teamId || state.lastTeamId || (teams[0] && teams[0].id) || null;
        if (tId && (r.explicit || teamId)) {
          hits.push({ start: r.start, newPlayer: { teamId: tId, number: r.number }, by: teamId ? 'team + number (new)' : 'number (new, guessed team)', strong: !!teamId });
        } else if (tId) {
          hits.push({ start: r.start, newPlayer: { teamId: tId, number: r.number }, by: 'number (new, guessed team)', strong: false });
        }
      } else {
        // Same number on both teams, no team said, no recent team to go on.
        hits.push({ start: r.start, ambiguous: candidates.map(function (p) { return p.id; }), by: 'number (both teams)', strong: false });
      }
    });
    nameRefs.forEach(function (r) {
      if (hits.some(function (h) { return h.playerId === r.playerId; })) return;
      hits.push({ start: r.start, playerId: r.playerId, by: r.firstOnly ? 'first name' : 'name', strong: !r.firstOnly });
    });
    // earlier mention first; on a tie a jersey number beats a name
    hits.sort(function (a, b) { return (a.start - b.start) || ((a.playerId && /name/.test(a.by) ? 1 : 0) - (b.playerId && /name/.test(b.by) ? 1 : 0)); });

    var plan = {
      text: String(text).trim(),
      playerIds: [],
      newPlayers: [],
      ambiguous: null,
      teamId: teamHits.length ? teamHits[0].teamId : null,
      matchedBy: null,
      confidence: 'low',
      tags: findTags(t),
      tone: tone(t),
      rating: findRating(t)
    };

    if (hits.length) {
      var first = hits[0];
      plan.matchedBy = first.by;
      plan.confidence = first.strong ? 'high' : 'medium';
      hits.forEach(function (h) {
        if (h.playerId && plan.playerIds.indexOf(h.playerId) < 0) plan.playerIds.push(h.playerId);
        if (h.newPlayer) plan.newPlayers.push(h.newPlayer);
        if (h.ambiguous && !plan.ambiguous) plan.ambiguous = h.ambiguous;
      });
      if (!plan.playerIds.length && !plan.newPlayers.length && plan.ambiguous) plan.confidence = 'low';
      // primary player = the first one mentioned
      plan.primary = first.playerId || (first.newPlayer ? 'new:0' : null);
    } else if (state.lastPlayerId) {
      plan.playerIds = [state.lastPlayerId];
      plan.matchedBy = 'carried over from last note';
      plan.confidence = 'low';
      plan.primary = state.lastPlayerId;
    } else {
      plan.matchedBy = 'no player heard';
      plan.primary = null;
    }
    return plan;
  }

  /**
   * Chrome sometimes hands back one long final result covering several players.
   * Split before each team-qualified jersey reference ("... white 7 ...") when the piece before it is a real sentence.
   */
  function split(text, state) {
    var raw = String(text || '').trim();
    var t = normalize(raw);
    if (!t) return [];
    var tokens = t.split(' ');
    var refs = findNumberRefs(tokens, findTeams(tokens, state.teams || []))
      .filter(function (r) { return r.teamId; });
    // Only cut where the speaker clearly moved on ("... and white 7 ...", "... then blue 3 ..."),
    // so "12 feeds white 7" stays one note that mentions both players.
    var CONNECTOR = /^(and|then|now|next|also|ok|okay|alright)$/;
    var cuts = [0], drop = {};
    refs.forEach(function (r) {
      var lastCut = cuts[cuts.length - 1];
      if (r.start - lastCut >= 4 && CONNECTOR.test(tokens[r.start - 1] || '')) { cuts.push(r.start); drop[r.start - 1] = 1; }
    });
    if (cuts.length === 1) return [raw];
    var pieces = [];
    for (var i = 0; i < cuts.length; i++) {
      var end = cuts[i + 1] === undefined ? tokens.length : cuts[i + 1];
      if (drop[end - 1]) end -= 1;
      pieces.push(tokens.slice(cuts[i], end).join(' '));
    }
    return pieces;
  }

  function splitCells(line, delim) {
    if (delim === '\t') return line.split('\t').map(function (c) { return c.trim(); });
    var cells = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (ch === delim && !q) { cells.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  }

  function normGrad(v) {
    var m = String(v || '').match(/(?:^|\D)((?:19|20)\d{2})(?:\D|$)/);
    if (m) return m[1];
    m = String(v || '').trim().match(/^'?(\d{2})$/);
    return m ? '20' + m[1] : '';
  }

  // Spreadsheet / CSV export with a header row: "#, First, Last, Pos, Grad Year, High School, ..."
  function parseTable(lines) {
    var delim = lines[0].indexOf('\t') >= 0 ? '\t' : ',';
    var head = splitCells(lines[0], delim).map(function (h) { return h.toLowerCase().replace(/[^a-z#. ]/g, '').trim(); });
    var col = {};
    head.forEach(function (h, i) {
      if (col.number == null && /^(#|no\.?|num|number|jersey|jersey #|jersey no\.?|jersey number|uniform|uniform #|uniform number)$/.test(h)) col.number = i;
      else if (col.first == null && /^first( name)?$/.test(h)) col.first = i;
      else if (col.last == null && /^last( name)?$/.test(h)) col.last = i;
      else if (col.name == null && /^(name|player|player name|full name|athlete|athlete name)$/.test(h)) col.name = i;
      else if (col.position == null && /^(pos\.?|position|positions)$/.test(h)) col.position = i;
      else if (col.grad == null && /(grad|class|yog|year)/.test(h)) col.grad = i;
    });
    if (col.number == null || (col.first == null && col.last == null && col.name == null)) return null;
    var out = [];
    lines.slice(1).forEach(function (line) {
      var c = splitCells(line, delim);
      var num = parseInt(String(c[col.number] || '').replace(/[^\d]/g, ''), 10);
      var first = col.first != null ? c[col.first] || '' : '';
      var last = col.last != null ? c[col.last] || '' : '';
      if (col.name != null && !first && !last) {
        var nm = (c[col.name] || '').trim();
        if (nm.indexOf(',') > 0) { last = nm.split(',')[0].trim(); first = nm.split(',').slice(1).join(' ').trim(); }
        else { var w = nm.split(/\s+/); first = w.length > 1 ? w[0] : ''; last = w.length > 1 ? w.slice(1).join(' ') : w[0] || ''; }
      }
      if (isNaN(num) && !first && !last) return;
      out.push({ number: isNaN(num) || num > 99 ? null : num, first: first, last: last,
        position: col.position != null ? String(c[col.position] || '').toUpperCase() : '',
        grad: col.grad != null ? normGrad(c[col.grad]) : '' });
    });
    return out;
  }

  /** Parses a roster: a spreadsheet/CSV with a header row, or free lines like "12 Jake Smith A 2028" / "#7, Ava Jones, M, '29". */
  function parseRoster(textBlock) {
    var lines = String(textBlock || '').replace(/^﻿/, '').split(/\r?\n/).filter(function (l) { return l.trim(); });
    if (!lines.length) return [];
    if (/[\t,]/.test(lines[0])) {
      var table = parseTable(lines);
      if (table) return table;
    }
    var out = [];
    lines.forEach(function (line) {
      var l = line.trim();
      var parts = l.replace(/[#,\t|]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ');
      var number = null, names = [], position = '', grad = '', done = false;
      parts.forEach(function (p) {
        var clean = p.replace(/[()]/g, '');
        if (number === null && /^\d{1,2}$/.test(clean)) { number = parseInt(clean, 10); return; }
        if (/^'?\d{2}$/.test(clean) && number !== null && names.length) { grad = '20' + clean.replace("'", ''); done = true; return; }
        if (/^(19|20)\d{2}$/.test(clean)) { grad = clean; done = true; return; }
        if (POSITION.test(clean) && names.length >= 1) { position = clean.toUpperCase(); done = true; return; }
        // after position/grad, the rest is school, town, height etc.: not part of the name
        if (!done && names.length < 3 && /^[A-Za-z][A-Za-z.'-]*$/.test(clean)) names.push(clean);
      });
      if (number === null && !names.length) return;
      out.push({
        number: number,
        first: names.length > 1 ? names[0] : '',
        last: names.length > 1 ? names.slice(1).join(' ') : (names[0] || ''),
        position: position,
        grad: grad
      });
    });
    return out;
  }

  /**
   * Breaks a pasted transcript (Voice Memos / Notes / dictation) into utterances.
   * Splits on line breaks and sentence ends; glues tiny fragments like "Blue 12." onto the next sentence.
   */
  function splitTranscript(textBlock, state) {
    state = state || { teams: [], players: [] };
    function mentionsPlayer(str) {
      var tk = normalize(str).split(' '), th = findTeams(tk, state.teams || []);
      return findNumberRefs(tk, th).length > 0 || findNameRefs(tk, state.players || [], th).length > 0;
    }
    var raw = String(textBlock || '')
      .replace(/^﻿/, '')
      .replace(/\r/g, '')
      // timestamps some apps put in front of lines: "0:42", "[00:01:13]", "12:03 PM"
      .replace(/^\s*\[?\(?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp][Mm])?\]?\)?\s*[-–—:]?\s*/gm, '')
      .replace(/\b[Nn]o\.\s*(\d)/g, 'number $1')
      .replace(/#\s*(\d)/g, 'number $1');
    var parts = [];
    raw.split(/\n+/).forEach(function (line) {
      line.split(/(?<=[.!?])\s+/).forEach(function (s) {
        s = s.replace(/^[\s\-–—•*]+/, '').replace(/[.!?]+$/, '').trim();
        if (s) parts.push(s);
      });
    });
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var cur = parts[i];
      var words = normalize(cur).split(' ').filter(Boolean).length;
      if (words <= 3 && !detectCommand(normalize(cur))) {
        var ref = mentionsPlayer(cur);
        // "Blue 12." on its own: the description is in the next sentence.
        if (ref && i + 1 < parts.length && !detectCommand(normalize(parts[i + 1]))) { parts[i + 1] = cur + ', ' + parts[i + 1]; continue; }
        // "Rating 5." / "Nice." on its own: it belongs to the sentence before.
        if (!ref && out.length && !detectCommand(normalize(out[out.length - 1]))) { out[out.length - 1] += ', ' + cur; continue; }
      }
      out.push(cur);
    }
    return out;
  }

  // ---------- position checklists ----------
  var YES_STRICT = /^(yes|yeah|yep|yup|ya|yea|check)$/;
  var NO_STRICT = /^(no|nope|nah|negative)$/;
  var YES_LOOSE = /^(yes|yeah|yep|yup|ya|yea|check|checked|good|great|solid|strong|plus|definitely)$/;
  var NO_LOOSE = /^(no|nope|nah|negative|not|bad|poor|weak|minus)$/;
  var SKIP = /^(is|was|a|an|the|on|for|his|her|looks|look|it|that)$/;

  /** Which checklist applies to a roster position string. */
  function positionKey(pos) {
    var p = String(pos || '').toLowerCase().split(',')[0];
    if (/goal/.test(p)) return 'G';
    if (/face ?off|fogo|\bfo\b/.test(p)) return 'FO';
    if (/long ?stick|\blsm\b/.test(p)) return 'LSM';
    if (/ssdm|short ?stick ?d/.test(p)) return 'SSDM';
    if (/defen|^d$/.test(p.trim())) return 'D';
    if (/attack|^a$/.test(p.trim())) return 'A';
    if (/mid|middie|^m$/.test(p.trim())) return 'M';
    return '';
  }

  function labelKeys(label) {
    var all = normalize(label).split(' ').filter(Boolean);
    var w = all.filter(function (x) { return x.length > 2 && !/^(and|the|with|for|off)$/.test(x); });
    // key word + how many of the label's words follow it ("ground balls" -> skip "balls")
    return w.length ? [{ key: w[0], rest: all.slice(all.indexOf(w[0]) + 1).filter(function (x) { return !/^(and|&)$/.test(x); }) }] : [];
  }

  /**
   * Finds yes/no checklist answers in a note.
   *  - in order: "checklist yes yes no yes no", or any run of 3+ bare yes/no words
   *  - by name:  "footwork yes", "approach no", "yes on footwork"
   * labels: the player's checklist items in order. Returns { label: 'y'|'n' } or null.
   */
  function parseChecks(text, labels) {
    if (!labels || !labels.length) return null;
    var t = normalize(text).split(' ');
    var out = {}, found = false;
    // ordered run
    var start = -1;
    for (var i = 0; i < t.length; i++) if (/^(checklist|checks)$/.test(t[i]) || (t[i] === 'check' && t[i + 1] === 'list')) { start = i + (t[i] === 'check' ? 2 : 1); break; }
    function runFrom(k) {
      var seq = [];
      while (k < t.length && (YES_STRICT.test(t[k]) || NO_STRICT.test(t[k]))) { seq.push(YES_STRICT.test(t[k]) ? 'y' : 'n'); k++; }
      return seq;
    }
    var seq = start >= 0 ? runFrom(start) : [];
    if (!seq.length) {
      for (var j = 0; j < t.length; j++) {
        var s2 = runFrom(j);
        if (s2.length >= 3) { seq = s2; break; }
        if (s2.length) j += s2.length - 1;
      }
    }
    seq.slice(0, labels.length).forEach(function (v, k) { out[labels[k]] = v; found = true; });
    // named answers
    labels.forEach(function (label) {
      labelKeys(label).forEach(function (lk) {
        var key = lk.key;
        for (var i = 0; i < t.length; i++) {
          if (t[i] !== key && !(key.length >= 5 && t[i].length >= 4 && levenshtein(t[i], key) <= 1)) continue;
          var k = i + 1, hops = 0;
          lk.rest.forEach(function (w) { if (t[k] === w || (t[k] && w.length >= 4 && levenshtein(t[k], w) <= 1)) k++; });
          while (k < t.length && SKIP.test(t[k]) && hops < 2) { k++; hops++; }
          // "footwork not good" -> no
          if (t[k] === 'not' && t[k + 1] && YES_LOOSE.test(t[k + 1])) { out[label] = 'n'; found = true; continue; }
          // "…, yes on communication": that yes belongs to the next item
          var forward = t[k] && t[k + 1] !== 'on';
          if (forward && YES_LOOSE.test(t[k])) { out[label] = 'y'; found = true; continue; }
          if (forward && NO_LOOSE.test(t[k])) { out[label] = 'n'; found = true; continue; }
          if (t[i - 1] === 'on' && t[i - 2] && YES_STRICT.test(t[i - 2])) { out[label] = 'y'; found = true; }
          else if (t[i - 1] === 'on' && t[i - 2] && NO_STRICT.test(t[i - 2])) { out[label] = 'n'; found = true; }
        }
      });
    });
    return found ? out : null;
  }

  /**
   * Handedness from speech: L, R, L/r (mainly left, usable right), R/l (mainly right, usable left), L/R (two-handed).
   */
  function parseHand(text) {
    var t = ' ' + normalize(text) + ' ';
    if (/ (two|2) ?handed | both hands | ambidextrous | either hand | equally (good )?(with )?both /.test(t)) return 'L/R';
    var USABLE = '(with )?(a |an )?(usable|decent|ok|okay|good|solid|serviceable|can use( his| her| the)?|can go( to)?|uses?( his| her| the)?|some|functional)';
    var lr = new RegExp(' (lefty|left|left handed|mainly left|mostly left|primarily left) ' + USABLE + ' (right|righty|right hand) ');
    var rl = new RegExp(' (righty|right|right handed|mainly right|mostly right|primarily right) ' + USABLE + ' (left|lefty|left hand) ');
    if (lr.test(t)) return 'L/r';
    if (rl.test(t)) return 'R/l';
    var m = t.match(/ hand(edness|ed)? (is )?(left|right|lefty|righty|l|r) /);
    if (m) return /^l/.test(m[3]) ? 'L' : 'R';
    if (/ (lefty|left handed|left only|strictly left|only left|all lefty) /.test(t)) return 'L';
    if (/ (righty|right handed|right only|strictly right|only right) /.test(t)) return 'R';
    return null;
  }

  var api = { route: route, split: split, splitTranscript: splitTranscript, parseRoster: parseRoster, parseChecks: parseChecks, parseHand: parseHand, positionKey: positionKey, normalize: normalize, _levenshtein: levenshtein };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ScoutRouter = api;
})(typeof window !== 'undefined' ? window : this);
