// node tools/build-vision-font.cjs tools/vendor/Nds9ToFonts.js <Japanese .nds> <private output folder>
// Only the converter is bundled; keep the ROM and resulting G12B outside the repository.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const [converter, romPath, destination] = process.argv.slice(2);
if (!destination) throw Error('Specify the converter directory, .nds file and private output directory');
for (const name of ['constants', 'gp2', 'font-parser']) {
    require(path.resolve(converter, 'nds-font-converter/js', name + '.js'));
}

// Locate the two unmodified archives by FAT size and the converter's expected checksum.
function readAt(fd, offset, length) {
    const data = Buffer.alloc(length);
    if (fs.readSync(fd, data, 0, length, offset) !== length) throw Error('Truncated NDS file');
    return data;
}
function fontFiles(fd) {
    const header = readAt(fd, 0x48, 8);
    const length = header.readUInt32LE(4);
    if (!length || length > 65536 * 8 || length % 8) throw Error('Invalid FAT');
    const fat = readAt(fd, header.readUInt32LE(0), length);
    return NdsFontConstants.GP2_TARGETS.flatMap(({expected, outputPrefix}) => {
        for (let i = 0; i < length; i += 8) {
            const start = fat.readUInt32LE(i);
            if (fat.readUInt32LE(i + 4) - start !== expected.size) continue;
            const data = readAt(fd, start, expected.size);
            if (createHash('sha256').update(data).digest('hex') !== expected.sha256) continue;
            return NdsFontGp2.parseGp2(new Uint8Array(data)).map(f => ({...f, path: outputPrefix + '/' + f.path}));
        }
        throw Error('Not found: ' + expected.name);
    });
}
const fd = fs.openSync(romPath, 'r');
let files;
try { files = fontFiles(fd); } finally { fs.closeSync(fd); }
const glyphs = NdsFontParser.parseFonts(files).glyphsBySize['12x12'];
// G12B, uint32 LE version/count, then records: code point and 6 pairs of 12-bit columns.
const bin = Buffer.alloc(12 + glyphs.length * 28);
bin.write('G12B');
bin.writeUInt32LE(1, 4);
bin.writeUInt32LE(glyphs.length, 8);
glyphs.forEach(({assignedCodepoint, rows}, idx) => {
    const base = 12 + 28 * idx;
    bin.writeUInt32LE(assignedCodepoint, base);
    for (let x = 0; x < 12; x += 2) {
        let word = 0;
        for (let y = 0; y < 12; y++) {
            if (rows[y][x] === '#') word |= 1 << y;
            if (rows[y][x + 1] === '#') word |= 1 << (12 + y);
        }
        bin.writeUInt32LE(word, base + 4 + x * 2);
    }
});
const out = fs.realpathSync(destination);
const root = fs.realpathSync(path.join(__dirname,'..'));
if (out === root || out.startsWith(root + path.sep)) throw Error('Choose a private folder outside the repository');
const target = path.join(out,'glyphs12.bin');
fs.writeFileSync(target, bin, {mode: 0o600, flag: 'wx'});
console.log(`${glyphs.length} glyphs / ${bin.length} bytes → ${target}`);
