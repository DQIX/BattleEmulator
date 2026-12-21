// Run with `node --test tools/test-vision-solver.cjs`. Optional: pass RGB24 screen frames
// on stdin with `node tools/test-vision-solver.cjs --rgb 10` (960x720, 10 samples/s).
'use strict';
const fs=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const html=fs.readFileSync(path.resolve(__dirname,'../public/vision_solver.html'),'utf8');
const script=id=>html.split(`id="${id}">`)[1].split('</script>')[0];
const lab=Function(script('core')+';return GlyphLab')();
const dict=new lab.BattleSet(JSON.parse(script('battle')));
if (process.argv[2]==='--rgb') {
    const fps=Number(process.argv[3]);
    assert(fps>0);
    const size=960*720*3, buf=Buffer.alloc(size);
    const recognize=lab.recognizer(dict,{auto:true}), decide=lab.ruleReader();
    let n=0, used=0, ms=0, last='';
    for (;;) {
        const count=fs.readSync(0,buf,used,size-used);
        if (!count) break;
        used+=count;
        if (used!==size) continue;
        const start=performance.now();
        const rows=recognize(buf,3), result=decide(rows,n/fps);
        ms+=performance.now()-start;
        const message=JSON.stringify(result);
        if (message!==last) console.log(JSON.stringify({seconds:n/fps,text:rows.map(r=>r.text),...result}));
        last=message;
        used=0; n++;
    }
    assert(n>0 && used===0,'Expected whole RGB24 frames');
    console.error(`${n} frames, ${(ms/n).toFixed(3)} ms/frame, excluding decode`);
} else {
    const test=require('node:test');
    const row=(text,damage=null)=>({text,y:172,damage:damage==null?null:{value:damage,sum:false}});
    test('standalone page wiring and battle dictionary',()=>{
        new Function(script('ui'));
        for(const [,id] of script('ui').matchAll(/\$\('([^']+)'\)/g)) assert(html.includes(`id="${id}"`),id);
        for(const ch of 'メタルスライムＡＢなぞの黒騎士ひらりと０１２３４５６７８９ダメージ') assert(dict.idx.has(ch),ch);
        assert(!html.includes('application/octet-stream'));
    });
    test('two observations; unrelated noise and line breaks do not defeat a rule',()=>{
        const decide=lab.ruleReader();
        const a=[row('なぞの黒騎士は'),row('いなずまづきを はなった！')];
        assert.equal(decide(a,0).actionId,null);
        assert.equal(decide(a,0).actionId,null);
        assert.equal(decide([...a,row('□')],.1).actionId,78);
        decide([row('さみだれづき')],.2);
        assert.equal(decide([row('さみだれづき')],.3).actionId,80);
        decide([row('メタルスライムＡに')],.4);
        assert.equal(decide([row('メタルスライムＡに')],.5).mode,'MetalSlime');
    });
    test('a dodge is zero, not a missing number; conflicting results abstain',()=>{
        const decide=lab.ruleReader();
        const a=[row('ひらりと 身を かわした！')];
        assert.equal(decide(a,0).damage,null);
        assert.equal(decide(a,.1).damage.value,0);
        assert.equal(decide([], .2).damage,null);
        const both=[...a,row('４７の ダメージ！',47)];
        decide(both,.3);
        assert.equal(decide(both,.4).damage,null);
    });
    test('text alone never produces a number; seek gaps break confirmation',()=>{
        const decide=lab.ruleReader();
        const text='４７の ダメージ！';
        decide([row(text)],0);
        assert.equal(decide([row(text)],.1).damage,null);
        decide([row(text,47)],.2);
        assert.equal(decide([row(text,47)],1).damage,null);
        assert.equal(decide([row(text,47)],1.1).damage.value,47);
    });
    test('blank input and arbitrary feature rows',()=>{
        const auto=lab.recognizer(dict,{auto:true});
        assert.deepEqual(auto(new Uint8Array(960*720*4)),[]);
        assert.throws(()=>auto(new Uint8Array(2)));
        assert.throws(()=>lab.recognizer(dict,{charset:'☃'}));
    });
}
