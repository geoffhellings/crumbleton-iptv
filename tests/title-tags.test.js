// Show tags in guide titles: some providers mark shows with small raised letters ("Jeopardy! ᴺᵉʷ", "News ᴸᶦᵛᵉ").
// epg.js titleTags takes them out (series matching, the Plex guide); player.html has the same rule (titleAndTags).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { titleTags } = require('../epg');
const { playerScript } = require('./helpers');

const CASES = [
  ['Jeopardy! ᴺᵉʷ', 'Jeopardy!', ['NEW']],
  ['NBC4 News @ 11AM  ᴸᶦᵛᵉ', 'NBC4 News @ 11AM', ['LIVE']],
  ['Show ᴺᵉʷ ᴸᶦᵛᵉ', 'Show', ['NEW', 'LIVE']],
  ['July 4ᵗʰ Fireworks', 'July 4ᵗʰ Fireworks', []],   // starts with a small letter: not a tag
  ['Plain title', 'Plain title', []],
  ['ᴺᵉʷ', 'ᴺᵉʷ', ['NEW']],                         // nothing else left: the title stays as it was
  ['', '', []],
  [null, '', []],
];

test('titleTags: raised-letter tags come out of the title; "4ᵗʰ" stays', () => {
  for (const [input, title, tags] of CASES) assert.deepEqual(titleTags(input), { title, tags }, String(input));
});

test('the player uses the same rule (titleAndTags)', () => {
  const script = playerScript().code;   // (the page's files and inline part, in order)
  const line = (text, name) => { const i = text.indexOf(name); assert.ok(i >= 0, name); return text.slice(i, text.indexOf('\n', i)); };
  const srv = fs.readFileSync(path.join(__dirname, '..', 'epg.js'), 'utf8');
  assert.equal(line(script, 'const TAG_RE = '), line(srv, 'const TAG_RE = '), 'same pattern in player.html and epg.js');
  const fn = new Function(line(script, 'const TAG_RE = ') + '\n' + line(script, 'const SMALL_CAPS = ') + '\n' +
    script.slice(script.indexOf('function titleAndTags('), script.indexOf('function cleanEpgTitles(')) + '\nreturn titleAndTags;')();
  for (const [input, title, tags] of CASES) assert.deepEqual(fn(input), { title, tags }, String(input));
});
