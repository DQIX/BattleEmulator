'use strict';
// DQ9 battle message reader. No camera, DOM or template matcher required.
const VisionNew = (() => {
    function pop(v) {
        v -= (v >>> 1) & 0x55555555;
        v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
        return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    }
    function equal(a, b) {
        if (!a || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
        return true;
    }
    // Public classifier: counts in 2x2 blocks from sampled video, not the source bitmaps.
    function signature(cols, x, out) {
        let i = 0;
        for (let j=x; j<x+12; j+=2) {
            let a = cols[j], b = cols[j+1];
            for (let k=0; k<6; k++, a>>>=2, b>>>=2) out[i++] = pop(a&3)+pop(b&3);
        }
        return out;
    }
    class BattleSet {
        constructor(table) {
            this.chars = Object.keys(table);
            this.idx = new Map(this.chars.map((ch,i) => [ch,i]));
            this.size = this.chars.length;
            this.ink = new Uint8Array(this.size);
            this.features = new Uint8Array(36*this.size);
            this.query = new Uint8Array(36);
            this.chars.forEach((ch,i) => {
                if (!/^[0-4]{36}$/.test(table[ch])) throw Error('特徴辞書が不正です');
                for (let j=0;j<36;j++) {
                    const value = Number(table[ch][j]);
                    this.features[36*i+j] = value;
                    this.ink[i] += value;
                }
            });
        }
        nearest(cols, x, count, allowed) {
            const q = signature(cols, x, this.query);
            let best = -1, dist = 145;
            const ids = allowed || this.chars;
            for (let a=0; a<ids.length; a++) {
                const i = allowed ? ids[a] : a;
                if (Math.abs(this.ink[i]-count) >= dist) continue;
                let d = 0;
                for (let k=0, off=i*36; k<36 && d<dist; k++) d += Math.abs(this.features[off+k]-q[k]);
                if (d < dist) {dist = d; best = i; if (!dist) break;}
            }
            if (best < 0) return null;
            const sum = count + this.ink[best];
            return {idx:best, char:this.chars[best], x, dist, iou:(sum-dist)/(sum+dist)};
        }
    }
    // Optional local G12B reference dictionary, used to label the training samples.
    class Dictionary {
        constructor(buffer) {
            const data = new DataView(buffer);
            if (data.byteLength < 12 || data.getUint32(0) !== 0x47313242 || data.getUint32(4,true) !== 1)
                throw Error('G12B 辞書（glyphs12.bin）を指定してください');
            this.size = data.getUint32(8,true);
            if (!this.size || this.size > 65535 || data.byteLength !== 12 + this.size * 28) throw Error('辞書サイズが不正です');
            this.chars = [];
            this.idx = new Map();
            this.words = new Uint32Array(this.size * 6);
            this.ink = new Uint8Array(this.size);
            this.index = Array.from({length:6}, () => new Map());
            this.seen = new Uint32Array(this.size);
            this.serial = 0;
            for (let i = 0; i < this.size; i++) {
                const offset = 12 + i * 28;
                const ch = String.fromCodePoint(data.getUint32(offset,true));
                this.chars.push(ch);
                this.idx.set(ch, i);
                for (let j = 0; j < 6; j++) {
                    const v = data.getUint32(offset + 4 + 4*j,true);
                    if (v > 0xffffff) throw Error('辞書の列データが不正です');
                    this.words[i*6+j] = v;
                    this.ink[i] += pop(v);
                    const index = this.index[j];
                    if (!index.has(v)) index.set(v, []);
                    index.get(v).push(i);
                }
            }
        }
        column(i,x) { return (this.words[i*6 + (x>>1)] >>> ((x&1)*12)) & 4095; }
        // Six 24-bit inverted indices. With <=5 errors at least one pair is identical.
        nearest(cols, start, count, allowed) {
            const w = this.words, q = new Uint32Array(6);
            const lists = [];
            for (let j = 0; j < 6; j++) {
                const x = start + j*2;
                q[j] = cols[x] | (cols[x+1] << 12);
                const list = this.index[j].get(q[j]);
                if (list) lists.push(list);
            }
            if (++this.serial > 0xffffffff) {this.seen.fill(0); this.serial = 1;}
            let best = -1, dist = 145;
            const tryId = i => {
                if (this.seen[i] === this.serial || !this.ink[i]) return;
                this.seen[i] = this.serial;
                if (Math.abs(this.ink[i]-count) >= dist) return;
                const k = i*6;
                let d = pop(q[2]^w[k+2]) + pop(q[3]^w[k+3]);
                if (d >= dist) return;
                d += pop(q[1]^w[k+1]) + pop(q[4]^w[k+4]);
                if (d >= dist) return;
                d += pop(q[0]^w[k]) + pop(q[5]^w[k+5]);
                if (d < dist) {dist = d; best = i;}
            };
            if (allowed) {
                for (const i of allowed) tryId(i);
            } else {
                for (const list of lists) {
                    for (const i of list) {tryId(i); if (!dist) break;}
                    if (!dist) break;
                }
                if (dist > 5) for (let i = 0; i < this.size; i++) tryId(i);
            }
            if (best < 0) return null;
            const sum = count + this.ink[best];
            return {idx:best, char:this.chars[best], x:start, dist, iou:(sum-dist)/(sum+dist)};
        }
    }
    // One scan covers the two 12px message lines in the upper-left 960x720 capture.
    const crop = {x:64,y:568,w:864,h:136};
    const pitch = 3.75, width = 216;
    function grid(pixels, channels, rect, xStart, yStart, w, h, opts) {
        const bits = new Uint8Array(w*h);
        const x0 = xStart*pitch - rect.x + (opts.dx ?? -0.25);
        const y0 = yStart*pitch - rect.y + (opts.dy || 0);
        const min = opts.light ?? 180;
        const maxS = opts.sat ?? 0.46;
        for (let y = 0; y < h; y++) {
            const sy = Math.floor(y0 + (y+.5)*pitch - .5);
            if (sy<0 || sy+1>=rect.h) continue;
            for (let x = 0; x < w; x++) {
                const sx = Math.floor(x0 + (x+.5)*pitch - .5);
                if (sx<0 || sx+1>=rect.w) continue;
                const i = (sy*rect.w+sx)*channels;
                const k = i + rect.w*channels;
                const r = pixels[i]+pixels[k]+pixels[i+channels]+pixels[k+channels];
                const g = pixels[i+1]+pixels[k+1]+pixels[i+channels+1]+pixels[k+channels+1];
                const b = pixels[i+2]+pixels[k+2]+pixels[i+channels+2]+pixels[k+channels+2];
                const v = Math.max(r,g,b);
                if (v >= min*4 && Math.min(r,g,b) >= v*(1-maxS)) bits[y*w+x] = 1;
            }
        }
        return bits;
    }
    function columns(bits,w,y0) {
        const cols = new Uint16Array(w);
        for (let y=0; y<12; y++) for (let x=0; x<w; x++) cols[x] |= bits[(y+y0)*w+x] << y;
        return cols;
    }
    function sample(pixels, channels, row, opts) {
        return columns(grid(pixels, channels, crop, 22, 154+18*row, width, 12, opts),width,0);
    }
    const screen = {x:0,y:0,w:960,h:720};
    // Rank stripes across the entire screen. Most 12px glyphs have a blank first row.
    function stripes(bits) {
        const scores = [];
        for (let y=0; y<=180; y++) {
            let score=0;
            for (let x=0; x<256; x++) {
                const pos=y*256+x;
                let ink=0;
                for (let k=1;k<=11;k++) ink+=bits[pos+k*256];
                if (!ink || ink>10) continue;
                const edge=bits[pos]+(bits[pos-256]||0)+(bits[pos+3072]||0);
                score += (edge ? -1 : 1) * Math.min(ink,5);
            }
            if (score>18) scores.push({y,score});
        }
        const peaks=[];
        for (const p of scores.sort((a,b)=>b.score-a.score)) {
            if (!peaks.some(q=>Math.abs(p.y-q.y)<8)) peaks.push(p);
            if (peaks.length===6) break;
        }
        return peaks.sort((a,b)=>a.y-b.y);
    }
    function inkAt(cols,x) {
        let n=0;
        for (let k=0;k<12;k++) n+=pop(cols[x+k]);
        return n;
    }
    // Locate the literal suffix first. Never parse a number out of unconstrained OCR text.
    function damageReader(dict) {
        const ids=s=>Array.from(s,c=>dict.idx.get(c));
        const digits=ids('０１２３４５６７８９'), suffix=ids('のダメージ'), total=ids('合計');
        if (![...digits,...suffix,...total].every(Number.isInteger)) return ()=>null;
        const offsets=[0,21,33,45,57];
        return ({cols,glyphs},contrast)=>{
            const anchors=new Map();
            for (const g of glyphs) {
                const j=suffix.indexOf(g.idx);
                if (j<0) continue;
                const x=g.x-offsets[j];
                anchors.set(x,(anchors.get(x)||0)+1);
            }
            const at=(x,i)=>dict.nearest(cols,x,inkAt(cols,x),[i])?.iou || 0;
            for (const [x,votes] of anchors) {
                if (votes<3 || x<12 || x+69>cols.length) continue;
                const fit=suffix.map((i,j)=>at(x+offsets[j],i));
                if (fit.filter(v=>v>=.65).length<4 || fit.reduce((a,b)=>a+b,0)<3.6) continue;
                let value='', left=x, valid=true;
                while (left>=12 && value.length<4) {
                    if (left>=24 && at(left-24,total[0])>.7 && at(left-12,total[1])>.7) break;
                    const col=left-12, count=inkAt(cols,col);
                    if (count<3) break;
                    const first=dict.nearest(cols,col,count,digits);
                    const others=digits.filter(i=>i!==first.idx);
                    const other=dict.nearest(cols,col,count,others);
                    if (first.iou<.72) {valid=false; break;}
                    if (first.iou-other.iou<.075) {
                        // Keep the first choice only when a stronger threshold separates it.
                        const high=contrast(), n=inkAt(high,col);
                        const same=dict.nearest(high,col,n,[first.idx]);
                        const rival=dict.nearest(high,col,n,others);
                        if (same.iou<.72 || same.iou-rival.iou<.075) {valid=false; break;}
                    }
                    value = digits.indexOf(first.idx)+value;
                    left=col;
                }
                if (!valid || !value || /^0\d/.test(value)) continue;
                const sum=left>=24 && at(left-24,total[0])>.7 && at(left-12,total[1])>.7;
                if (!sum && left>=12 && inkAt(cols,left-12)>2) continue;
                return {value:Number(value),sum,left,x};
            }
            return null;
        };
    }
    // Maximize explained ink, not the number of characters. Unexplained regions may be skipped.
    function decode(dict, cols, opts) {
        const n = cols.length, sum = new Uint16Array(n+1);
        const score = new Float32Array(n+1), pick = [];
        for (let i=0; i<n; i++) sum[i+1] = sum[i]+pop(cols[i]);
        for (let x=n-12; x>=0; x--) {
            score[x] = score[x+1];
            const count = sum[x+12]-sum[x];
            if (count < 3 || count > 106 || pop(cols[x]) > 4) continue;
            const g = dict.nearest(cols, x, count, opts.allowed);
            if (!g || g.iou < (opts.confidence ?? 0.65) || (count < 8 && g.dist > 1)) continue;
            const s = count - 1.5*g.dist + score[x+12];
            if (s > score[x]) {pick[x] = g; score[x] = s;}
        }
        let text = '', last = 0, matched = 0;
        const glyphs = [];
        for (let x=0; x<=n-12; x++) {
            const g = pick[x];
            if (!g) continue;
            if (sum[x]-sum[last] >= 8) text += '□';
            else if (x-last >= 5 && last) text += ' ';
            text += g.char;
            glyphs.push(g);
            matched += (sum[x+12]-sum[x]+dict.ink[g.idx]-g.dist)/2;
            last = x+12;
            x += 11;
        }
        if (sum[n]-sum[last] >= 8 && text) text += '□';
        return {text, glyphs, cols, coverage:matched/Math.max(1,sum[n])};
    }
    // Match the whole name against the original pixels, not a wildcard in the OCR text.
    // In particular, the small marks in パ and ン may disappear in compressed frames.
    function matchBossName(dict, row, name) {
        const first = row.glyphs[0];
        if (!first || first.char !== name[0] || row.text.startsWith(name)) return row;
        const end = first.x + 12 * name.length;
        if (end > row.cols.length) return row;
        const glyphs = [];
        let score = 0;
        for (let i = 0; i < name.length; i++) {
            const x = first.x + 12*i, idx = dict.idx.get(name[i]);
            if (idx == null) return row;
            const g = dict.nearest(row.cols, x, inkAt(row.cols,x), [idx]);
            if (!g || g.iou < .35) return row;
            score += g.iou;
            glyphs.push(g);
        }
        if (score / name.length < .83 || glyphs.filter(g=>g.iou >= .8).length < name.length-2) return row;
        const tail = decode(dict, row.cols.subarray(end), {});
        for (const g of tail.glyphs) g.x += end;
        return {...row, text:name + tail.text, glyphs:glyphs.concat(tail.glyphs)};
    }
    function recognizer(dict, options={}) {
        const opts = {...options};
        if (opts.charset) {
            opts.allowed = [...new Set(Array.from(opts.charset, c=>dict.idx.get(c)).filter(Number.isInteger))];
            if (!opts.allowed.length) throw Error('辞書に含まれる文字を指定してください');
        }
        const prev = [], damage = damageReader(dict);
        const contrastOpts={...opts,light:Math.min(255,(opts.light??180)+22)};
        return (pixels, channels=4) => {
            const rect=opts.auto ? screen : crop;
            function line(cols,y) {
                if (!equal(prev[y]?.cols,cols)) {
                    const row=decode(dict,cols,opts);
                    prev[y]=opts.bossName ? matchBossName(dict,row,opts.bossName) : row;
                    prev[y].y=y;
                }
                const r=prev[y];
                let high;
                const contrast=()=>high??=columns(grid(pixels,channels,rect,opts.auto?0:22,y,cols.length,12,contrastOpts),cols.length,0);
                return {...r,damage:damage(r,contrast)};
            }
            if (pixels.length !== rect.w*rect.h*channels) throw Error('入力サイズが不正です');
            if (!opts.auto) return [0,1].map(row=>line(sample(pixels,channels,row,opts),154+18*row));
            const bits=grid(pixels,channels,screen,0,0,256,192,opts);
            return stripes(bits).map(p=>line(columns(bits,256,p.y),p.y))
                .filter(r=>r.damage || (r.glyphs.length>=2 && r.coverage>=.48));
        };
    }
    function tracker() {
        let lastKey='', lastTime=-1, hits=0;
        return (rows,time)=>{
            const candidates=rows.filter(r=>r.damage);
            const hit=candidates.length===1 ? candidates[0] : null;
            const key=hit ? [hit.y,hit.damage.sum,hit.damage.value].join(':') : '';
            if (!key || key!==lastKey || time<lastTime || time-lastTime>.35) hits=0;
            if (key && (time!==lastTime || key!==lastKey)) hits++;
            lastTime=time;
            lastKey=key;
            return hits>=2 ? hit.damage : null;
        };
    }
    const battle = {
 "目": "000000223323202202202202202202122222",
 "あ": "010121021102133221023211022002011221",
 "い": "022220000002000022000000010000002220",
 "う": "001000102000202002112002012011000210",
 "え": "000001102011202110112121013002000002",
 "お": "010021020202133221022000012002011221",
 "か": "001001003221122001002002011221012000",
 "が": "001001003221122001002002122221111100",
 "き": "001000022122022202122202033211012110",
 "く": "000000001200002110020020110002000000",
 "ぐ": "000000001200002110020020112002002000",
 "け": "122221000000002000002002123221002000",
 "げ": "122221000000002000002002123221112000",
 "こ": "000011020012020002020002020002000001",
 "ご": "000011020012020002020002220002110001",
 "さ": "000000020121020202020202132202020200",
 "ざ": "010020020202020202130202132301120000",
 "し": "000000122220000002000002000002000120",
 "じ": "000000122220000002000002110002110120",
 "す": "010000020000022211022021132220020000",
 "ず": "010000021200022022133231220000110000",
 "ぜ": "001000123221002002002012123212112001",
 "そ": "001000203020222202222102202002002000",
 "ぞ": "001000203020223202222102122002021000",
 "た": "010002132220020011020202020202000102",
 "だ": "010002132220020011020202120202110102",
 "ち": "010000022300130202020202020202010020",
 "っ": "000000000200002001002002001102000120",
 "つ": "010000020000020002020002020020012210",
 "づ": "010000020000020002020002120020122210",
 "て": "010000020000021220031002030002020000",
 "で": "010000020000021220031002031102021100",
 "と": "000120111102012002011002020002000001",
 "ど": "000120111102012002011002130002110001",
 "な": "010020132200020021010202011322020010",
 "に": "000000122222000011020012020002020002",
 "ぬ": "000221023212020121132122020022002232",
 "ね": "010020132422011000020022020022012232",
 "の": "001220011002020220032001020002002220",
 "は": "122222000000020022020022132232020011",
 "ば": "122222000000020022020022132232130010",
 "ひ": "010220032002110002000002121221001000",
 "び": "010220032002110002000002122220112000",
 "ふ": "000011100210202002120202010021000221",
 "ぼ": "122222000000202022202022223232112011",
 "ま": "001000022022022022133232022020012001",
 "み": "000021020202021321021200000212001220",
 "む": "010210022021132212020002100002020021",
 "め": "000221022212020121132101020002002221",
 "も": "001000022000133222022002012002000121",
 "や": "001000013100002122130010022120012210",
 "ゅ": "000000003310002011013232002020001210",
 "ょ": "000000000012000022013231002002000000",
 "ら": "002210020200202002202002021102000120",
 "り": "000000123200021001200002110011012210",
 "る": "000100201111203022222023101102000120",
 "れ": "010020132422011000020000022221000012",
 "ろ": "000100201101203002222002101102000120",
 "わ": "010020132422011000020000020002012221",
 "を": "010100022111132022022202021312012001",
 "ん": "000012002310120200000221000002000022",
 "ア": "010000020001020002021220020200032100",
 "イ": "000100000200002000003222020000100000",
 "ウ": "000000022100020001130002020011012210",
 "エ": "000001020002020002032222020002010002",
 "オ": "010010020020020200022002132222020000",
 "カ": "001001002002123220002001002002002221",
 "ガ": "001001002002123220002001112002112221",
 "キ": "000100020200130200022322020200010200",
 "ギ": "000100020200130200022322130200120200",
 "ク": "000100122001020002020002020120012100",
 "グ": "000100122001020002020002130120122100",
 "コ": "010001020002020002020002020002022222",
 "ゴ": "010001020002020002020002120002132222",
 "ザ": "001000133200002002002002133221112000",
 "シ": "001000021101010002000002000020012200",
 "ジ": "001000021102010002000011110210112000",
 "ス": "000001020002020011020110032120000002",
 "ズ": "000001020002020011020110132120110002",
 "ソ": "010000012001000002000011000210022000",
 "ゾ": "010000012001000002000011110210112000",
 "タ": "000100002101130202020112020120012100",
 "ダ": "000100002101130202020112130120122100",
 "チ": "000100020201020202022321020200010200",
 "ッ": "001000000201002102000002001220000000",
 "テ": "001000022000022002022221022000012000",
 "デ": "001000022000022002022221122000112000",
 "ト": "000000122222002000000200000200000010",
 "ド": "000000122222002000000200110200110010",
 "ナ": "001000002001002002123220002000002000",
 "ニ": "000001020002020002020002020002010002",
 "ノ": "000001000002000011000110022100000000",
 "ハ": "000001000221022000000000022210000012",
 "バ": "000001000221022000000000132210110012",
 "パ": "000001000221022000000000032210120012",
 "ヒ": "000000123222002002002002011002010001",
 "ビ": "000000123222002002002002112002111001",
 "ブ": "010000020001020002020011132210110000",
 "ベ": "000110002100020000002000020200020020",
 "ホ": "010001020220020000132222020200020021",
 "ボ": "010001020220020000132222130200130021",
 "ポ": "010001020220020000132222030200140021",
 "マ": "010000020100020110020020020112032100",
 "ミ": "100010202020111111020202020202000001",
 "ム": "000001000122122102000011000220000022",
 "メ": "000001002002002011000210122120000001",
 "ャ": "000000002200000322001100002110001100",
 "ヤ": "001000123000002222002000020210022100",
 "ュ": "000001002002002002002022002202000001",
 "ョ": "000000001001002202002202003322000000",
 "ラ": "001000202000202002202002202021002200",
 "リ": "000000122200000001000002000011122210",
 "ル": "000001122221000000122222000002000120",
 "レ": "000000122223000002000002000020000200",
 "ン": "010000020002011002000011000210002000",
 "ー": "000000001100000200000200000200000100",
 "人": "000001000011001210122100000120000002",
 "像": "001000122222022111222222223333133121",
 "合": "001000012033022022112022022022002022",
 "呪": "022220032230122012202210202222122013",
 "士": "001000002002002002123223002002002001",
 "大": "010001020011021210132100020120020002",
 "女": "010001020202132112020020022212020002",
 "妖": "010000132221013102022021123220102002",
 "師": "022222122202122122203221223223202221",
 "幻": "001001012113111212111023200001222223",
 "弾": "102200222223012210032220033332133320",
 "怪": "012200122222111101211122212133110212",
 "教": "011110132221033332112111132221022202",
 "斬": "012211133333023321022222022000202222",
 "毒": "010110022332022222133332022223020333",
 "特": "021100132322021200022220133202022322",
 "番": "001100042333023222033333123322102222",
 "病": "001102032220021332123300022210022323",
 "盾": "000002232210222333233222222222221222",
 "石": "100010200322222202200202200202200222",
 "神": "010010120322032200022210133232033220",
 "突": "020101021202031220132310022211031202",
 "糸": "000101020311112300002222021200000212",
 "虫": "012201020202020202132323020202022322",
 "計": "010000222223221223011000123222002000",
 "身": "000011033322222222022231022222022322",
 "閃": "122222222001232011122120222002233223",
 "風": "122222211201223323222313222221000012",
 "騎": "122212233311111222022232131212011321",
 "魔": "000002033321034332123331034323023223",
 "黒": "000011233221222222233331222221122022",
 "！": "000000000000000000122212000000000000",
 "０": "000000022220200002200002122221000000",
 "１": "000000000000010000122221000000000000",
 "２": "000000020001200022200202122002000000",
 "３": "000000020020200002202002122221000000",
 "４": "000000000110001120011020132231000010",
 "５": "000000122110202002202002101221000000",
 "６": "000000022220202002202002111221000000",
 "７": "000000100000200000201221221000000000",
 "８": "000000021220202002202002122221000000",
 "９": "000000022010200202200202122321000000",
 "Ａ": "000000000121012120121020001220000011",
 "Ｂ": "000000122221202002202002122221000000",
 "Ｍ": "000000142221002210000221022000122221",
 "Ｐ": "000000122221200200200200122100000000"
};

    // One registry per battle. A subset can watch later messages without blocking
    // the frame loop. A new action ends the previous action's wait.
    function createRegistry(onSubmit) {
        const rules = [];
        let pending = null;
        const register = rule => { rules.push(rule); };
        function finish(text) {
            const current = pending;
            pending = null;
            current?.resolve(text);
        }
        register.await = (...tests) => {
            finish(null);
            return new Promise(resolve => { pending = {tests, resolve}; });
        };
        function submit(id) {
            finish(null);
            onSubmit(id);
        }
        const contains = (part, id) => str => {
            if (str.includes(part)) submit(id);
        };
        function dispatch(str) {
            const current = pending;
            if (current && current.tests.some(test => test(str)) && pending === current) finish(str);
            for (const rule of rules) rule(str);
        }
        return {register, contains, submit, dispatch, cancel: () => finish(null)};
    }

    // Load boss scripts after vision_new.js and before vision.js. Example schema:
    // VisionNew.registerBoss(branch, {
    //     emulatorId, bossName,                // optional variant and OCR name hint
    //     turnActions: {enemyOdd, enemyEven, ally},
    //     actions: {[id]: {names: {ja, en}, ally, damage}}, // false, true or 'total'
    //     setup({register, contains, submit, guard, getBattleState}) {
    //         register(contains(phrase, id));  // setup runs again on reset
    //         // getBattleState() returns {turn, slot, history}; guard() resolves a miss.
    //     },
    //     encode(history, h, m, s) { ... }    // optional; no default command format
    // });
    const bosses = new Map();
    function registerBoss(branch, definition) {
        if (!branch || typeof definition?.setup !== 'function' || !definition.actions) {
            throw Error('Expected branch, actions and setup');
        }
        const key = definition.emulatorId || '';
        if (!bosses.has(branch)) bosses.set(branch, new Map());
        const variants = bosses.get(branch);
        if (variants.has(key)) throw Error(`Duplicate OCR definition: ${branch}/${key}`);
        variants.set(key, definition);
    }
    function getBoss(emulator) {
        const variants = bosses.get(emulator?.branch);
        return variants?.get(emulator?.id) || variants?.get('') || null;
    }

    // Standalone reader examples; neither is registered for the GUI.
    function bilyouma({register, contains, submit}, guard) {
        const bossName = '病魔パンデルム';
        register(contains('ボミオス', 70));
        register(contains('ルカナン', 71));
        register(contains('あまいいき', 72));
        register(contains('特やくそう', 50));
        register(contains('特どくけしそう', 55));
        register(contains('ねむっている', 35));

        function attack(id) {
            submit(id);
            register.await(str => {
                if (str.includes('ひらりと')) guard('mikawasi.png');
                else if (str.includes('はじきかえした')) guard('guard.png');
                else return str.includes('のダメージ');
                return true;
            });
        }
        register(str => {
            if (str.includes(bossName + 'のこうげき')) attack(1);
            else if (str.startsWith('あのこうげき')) attack(25);
        });
    }

    // Supply the same evidence as the old crops, not an inferred turn or action.
    // In particular keep sub (inori.png), ally (dead.png), and the original
    // sleeping/slept/actionTaken/actionIndex/daibougilyo checks in the picker.
    function erugiosu({register}, hit) {
        register(str => {
            if (str.includes('目をさました')) hit('main', 'WakeUp.png');
            else if (str.includes('ねむっている')) hit('main', 'sleeping2.png');
            else if (str.includes('しんでしまった')) {
                hit('main', 'sleeping2.png');
                hit('ally', 'dead.png');
            } else if (str.includes('あやしいひとみ')) hit('main', 'ayasii.png');
            else if (str.includes('マダンテ')) hit('main', 'madannte.png');
            else if (str.includes('エルギオスのこうげき')) {
                hit('main', 'erugio.png');
                hit('sub', 'attack.png');
            } else if (str.startsWith('あのこうげき')) hit('ally', 'a_attack.png');
        });
    }

    // readRows accepts GlyphLab rows and a video timestamp in seconds. Return
    // inputs for handlePendingDamages / acceptCandidate; never write history here.
    function createReader(mode, pickErugiosuCandidate, getBattleState) {
        const profile = typeof mode === 'object' ? mode : null;
        const legacy = mode === 'erugiosu';
        if (!profile && !legacy && mode !== 'bilyouma') throw Error('Unknown vision mode: ' + mode);
        const bossName = mode === 'bilyouma' ? '病魔パンデルム' : profile?.bossName;
        if (legacy && typeof pickErugiosuCandidate !== 'function') throw Error('Erugiosu needs its original picker');
        const dict = new BattleSet(battle);
        const recognize = recognizer(dict, {bossName});
        const brighter = legacy ? null : recognizer(dict, {bossName, light:195});
        let registry, numeric, previous, lastTime, shown, candidate, matches, text, lastAction, lastActionAt;
        const hit = (slot, file) => { matches[slot] = {slot, file, score:1}; };
        function reset() {
            registry?.cancel();
            numeric = tracker();
            previous = shown = '';
            lastAction = null;
            lastActionAt = lastTime = -Infinity;
            registry = createRegistry(id => {
                if (profile && (!Number.isInteger(id) || !Object.hasOwn(profile.actions, id))) {
                    throw Error('Unregistered OCR action: ' + id);
                }
                candidate = {kind:'action', actionId:id, score:1, detail:text};
            });
            const guard = (file = 'guard.png') => hit('main', file);
            if (profile) profile.setup({...registry, guard, getBattleState});
            else if (legacy) erugiosu(registry, hit);
            else bilyouma(registry, guard);
        }
        reset();
        function readRows(rows, time, templateMatches = {}) {
            if (time < lastTime) reset();
            text = rows.map(row => row.text).join('').replace(/\s+/g,'');
            // A failed pixel check is not permission to guess from 病魔 alone.
            if (mode === 'bilyouma' && text.includes('病魔') && !text.includes(bossName)) text = '';
            matches = {...templateMatches};
            candidate = legacy ? pickErugiosuCandidate(templateMatches) : null;
            const stable = time > lastTime && time-lastTime <= .35 && text === previous;
            if (time !== lastTime) {
                lastTime = time;
                previous = text;
            }
            const damage = numeric(rows,time);
            if (!legacy && (damage || (stable && !text && time-lastActionAt > .5))) lastAction = null;
            if (stable && text && text === shown && lastAction != null) lastActionAt = time;
            if (stable && text !== shown) {
                shown = text;
                if (text && !candidate) {
                    registry.dispatch(text);
                    if (legacy) {
                        candidate = pickErugiosuCandidate(matches);
                    } else {
                        // A few corrupt frames in the middle of こうげき are not
                        // another attack. A result (including a dodge) releases it.
                        const id = candidate?.actionId;
                        if (id != null) {
                            if (id === lastAction) candidate = null;
                            lastAction = id;
                            lastActionAt = time;
                        } else if (matches.main || !text.includes('□')) {
                            lastAction = null;
                        }
                    }
                }
            }
            const damageReadings = damage ? {[damage.sum ? 'damage2' : 'damage1']:damage} : {};
            return {text, candidate, matches, damageReadings};
        }
        // Same 864x136 crop as vision_solver.html, from the unscaled camera frame.
        function readFrame(pixels, time, templateMatches, channels = 4) {
            const rows = recognize(pixels,channels);
            // Bright backgrounds can obscure the suffix. Retry the pixel check,
            // never substitute digits parsed from the recognized string.
            if (brighter && !rows.some(r => r.damage) && rows.some(r => /[０-９]の/.test(r.text))) {
                const retry = brighter(pixels,channels);
                rows.forEach((row,i) => { row.damage = retry[i].damage; });
            }
            return readRows(rows,time,templateMatches);
        }
        return {readFrame, readRows, reset};
    }

    // Without a definition the GUI is a read-only OCR preview.
    function createBattleReader(emulator, getBattleState) {
        const profile = getBoss(emulator);
        const reader = createReader(profile || {actions:{}, setup() {}}, null, getBattleState);
        return {...reader, profile};
    }

    return {BattleSet, Dictionary, signature, crop, screen, recognizer, decode, sample, tracker, battle,
        createRegistry, createReader, registerBoss, getBoss, createBattleReader};
})();

if (typeof module !== "undefined") module.exports = VisionNew;
