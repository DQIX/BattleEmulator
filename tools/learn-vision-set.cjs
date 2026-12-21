// Offline, developer-only. Input pairs: <raw RGB24 crops> <keyframe timestamps in seconds>.
// ffmpeg -skip_frame nokey -i input.mp4 -t 21600 -vf crop=864:136:64:568 -fps_mode passthrough -pix_fmt rgb24 -f rawvideo input.rgb
// ffprobe -v error -read_intervals 0%21600 -select_streams v -show_entries packet=pts_time,flags -of csv=p=0 input.mp4 | awk -F, '/K/{print $1}' > input.times
// node tools/learn-vision-set.cjs glyphs12.bin report.json input.rgb input.times [more pairs ...]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const [bin, report, ...pairs] = process.argv.slice(2);
if (!pairs.length || pairs.length%2) throw Error('Expected a dictionary, report and pairs of RGB/PTS files');
const file = path.resolve(__dirname, '../public/vision_solver.html');
const source = fs.readFileSync(file, 'utf8');
const core = source.split('<script id="core">')[1].split('</script>')[0];
const lab = Function(core + ';return GlyphLab;')();
const dict = new lab.Dictionary(Uint8Array.from(fs.readFileSync(bin)).buffer);
const read = lab.recognizer(dict);
const buf = Buffer.alloc(lab.crop.w*lab.crop.h*3);
const samples = new Map(), videos = [];
const battle = /ダメージ|こうげき|はなった|たおした|となえた|あらわれた|にげだした|かいふく|かわした|つかった|いちげき|テンション|ためた|ねらいすました|あがった|さがった|とまどって|きづいていない|きかなかった|かまえを|ビンタ|ＭＰを|チャージ|はいた|しめつけ|からみつけ|ぼうそう|まきおこした|みつめた|ひらりと|メタルスライム|はぐれメタル/;
for (let p=0;p<pairs.length;p+=2) {
    const times = fs.readFileSync(pairs[p+1],'utf8').trim().split(/\s+/).map(Number);
    const fd = fs.openSync(pairs[p], 'r');
    const shots = [];
    let frames = 0;
    for (const t of times) {
        if (t>=21600) break;
        if (!Number.isFinite(t) || fs.readSync(fd,buf)!==buf.length) throw Error(`Bad timestamp or short frame at ${t}`);
        frames++;
        const rows = read(buf,3);
        if (!rows.some(r=>r.coverage>=0.65 && battle.test(r.text))) continue;
        shots.push({t, text:rows.map(r=>r.text)});
        for (const r of rows) {
            if (r.coverage<0.55 || r.glyphs.length<2) continue;
            for (const g of r.glyphs) {
                if (g.iou<0.82 || g.dist>6 || !/^[ぁ-んァ-ヴー０-９一-龥Ａ-ＨＭＰ！？、。…]$/u.test(g.char)) continue;
                const a = samples.get(g.char) || [];
                a.push(lab.signature(r.cols,g.x,new Uint8Array(36)));
                samples.set(g.char,a);
            }
        }
    }
    fs.closeSync(fd);
    videos.push({frames,shots});
    console.log(`${frames} sampled / ${shots.length} battle-like / ${shots.filter(s=>s.text.join('').includes('メタルスライム')).length} metal slime`);
}
// Rounded block occupancies only; no source glyphs, frame images, or action IDs.
const table = {};
for (const ch of [...samples.keys()].sort()) {
    const a = samples.get(ch);
    if (a.length<2 && !'ＡＢ'.includes(ch)) continue;
    table[ch] = Array.from({length:36},(_,j)=>Math.round(a.reduce((s,v)=>s+v[j],0)/a.length)).join('');
}
// Rare messages may be absent from the sampled keyframes. Retain their
// aggregated features when rebuilding the standalone battle dictionary.
for (const ch of new Set('ブルドーガガレキ落あのこうげきやくそうにげせいすい')) {
    if (table[ch]) continue;
    const i = dict.idx.get(ch);
    if (i == null) throw Error(`Missing reference: ${ch}`);
    const cols = Array.from({length:12}, (_,x)=>dict.column(i,x));
    table[ch] = lab.signature(cols,0,new Uint8Array(36)).join('');
}
if (![...'メタルスライムＡＢ０１２３４５６７８９'].every(c=>table[c])) throw Error('Missing required training samples');
const next = source.replace(/(<script type="application\/json" id="battle">)[^<]+/, '$1'+JSON.stringify(table,null,1));
fs.writeFileSync(report,JSON.stringify({videos,counts:Object.fromEntries([...samples].map(([ch,a])=>[ch,a.length]))},null,2));
fs.writeFileSync(file,next);
console.log(`${Object.keys(table).length} battle features: ${Object.keys(table).join('')}`);
