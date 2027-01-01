"""Offline browser regression. Private inputs and baseline are optional."""

import argparse, json, shutil
from pathlib import Path
from playwright.sync_api import sync_playwright
from audit import audit

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--inputs", type=Path)
parser.add_argument("--libs", type=Path)
parser.add_argument("--baseline", type=Path)
args = parser.parse_args()
if any(vars(args).values()) and not all(vars(args).values()):
    parser.error("Supply all three private mode arguments")


if args.libs:
    for name in ("xlsx.full.min.js", "jszip.min.js"):
        if not (args.libs / name).is_file():
            parser.error(f"Missing library {name}")


def route(r):
    if r.request.url == "http://localhost/index.html":
        return r.fulfill(path=root / "FinAnalyst_v3.7.9.html")
    name = r.request.url.split("/")[-1]
    if args.libs and name in ("xlsx.full.min.js", "jszip.min.js"):
        return r.fulfill(path=args.libs / name, content_type="application/javascript")
    r.abort()


def synthetic(page):
    data = {}
    for form, lines in {
        "Баланс": {
            1105: 10,
            1100: 300,
            1200: 700,
            1210: 100,
            1215: 20,
            1250: 50,
            1300: 500,
            1330: 10,
            1400: 200,
            1410: 150,
            1500: 300,
            1510: 100,
            1600: 1000,
            1700: 1000,
        },
        "ОФР": {
            2110: 1000,
            2120: -600,
            2200: 400,
            2330: -50,
            2300: 350,
            2410: -70,
            2420: 20,
            2400: 300,
        },
        "ОДДС": {
            4110: 1050,
            4111: 1000,
            4114: 50,
            4121: -600,
            4123: -50,
            4100: 400,
            4221: -100,
        },
    }.items():
        data[form] = {
            "periods": ["2024", "2025"],
            "values": {str(k): {"2024": x * 0.8, "2025": x} for k, x in lines.items()},
        }
    scores = page.evaluate((root / "tests/scenario.js").read_text(), data)
    if [round(x, 6) for x in scores] != [
        97.353667, 97.970951, 97.276507, 97.437001, 95.387618
    ]:
        raise ValueError(scores)
    print("F9: 5 cases, manual input, presets, report, reset and 16 missing lines passed")
    edges = page.evaluate(
        """data => {
   const test = (changes) => {
     const c={info:{inn:'edge'},data};
     return calcFarmScore(c,'2025','2024',null,changes);
   };
   const zero=test({2110:0});
   return [
     test({1300:-1000}).baseScore===39,
     test({1600:0})===null,
     test({2110:0,2300:0,2400:0,4100:0})===null,
     test({2330:0}).results.find(r=>r.key==='ICR').norm===1,
     test({4100:-1}).results.filter(r=>r.key.startsWith('OCF/')).every(r=>r.norm===0),
     !zero.results.some(r=>['EBIT%','ROS','ATR','RTR'].includes(r.key)),
     Math.abs(zero.results.reduce((n,r)=>n+r.adjWeight,0)-1)<1e-10,
     COMBINED_PATTERNS.filter(p=>p.priority==='critical').map(p=>p.id).join()==='P1'
   ];
 }""",
        data,
    )
    if not all(edges):
        raise ValueError(edges)
    print("8 boundary checks passed")

    # Т2. Compare the published steps with the live tab and exercise the
    # order of cap, Delta and grade independently of the visible year filter.
    steps = json.loads((root / "docs/pdf-layout/score_steps.json").read_text(encoding="utf8"))
    page.evaluate("renderMethodology()")
    rows = page.locator("#m-score-steps tr").evaluate_all(
        "rows => rows.map(row => Array.from(row.cells, c => c.textContent))")
    assert rows == steps[0]["rows"]
    assert steps[1]["note"] in page.locator("#m-calculation").text_content()
    result = page.evaluate("""data => {
        const c = {info:{inn:'t2'}, data};
        for (const form of Object.values(data)) {
            form.periods = ['2022','2025'];
            for (const line of Object.values(form.values)) {
                line['2022'] = line['2024'];
                delete line['2024'];
            }
        }
        for (const code of [2200,2300,2400]) data['ОФР'].values[code]['2022'] = -100;
        data['ОДДС'].values[4100]['2022'] = -100;
        data['Баланс'].values[1300]['2022'] = 1;
        data['Баланс'].values[1500]['2022'] = 10000;
        const prev = farmPrevYear(c,'2025');
        const base = calcFarmScoreBase(c,prev,null);
        const score = calcFarmScore(c,'2025',prev,null,{1300:0});
        const solo = calcFarmScore(c,'2025',null,null,{1300:0});
        return [prev,base,score.baseScore,score.delta,score.finalScore,score.grade.grade,
                solo.delta,gradeForScore(39.99).grade,gradeForScore(42).grade];
    }""", data)
    prev, base, capped, delta, final, grade, solo, below, example = result
    assert prev == '2022' and capped == 39 and solo == 0, result
    assert delta == min(5, 0.3*(39-base)) and final == 39+delta > 40, result
    assert (grade, below, example) == ('D', 'E', 'D'), result
    print("T2: steps, year gap, cap before Delta and unrounded grade passed", result)


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=shutil.which("chromium"))
    page = browser.new_page(service_workers="block")
    page.route("**/*", route)
    page.goto("http://localhost/index.html")
    synthetic(page)
    if args.inputs:
        page.reload()
        files = sorted(
            (
                f
                for f in args.inputs.rglob("*")
                if f.suffix.lower() in (".xlsx", ".zip")
            ),
            key=lambda f: f.name,
        )
        page.evaluate(
            "document.body.appendChild(Object.assign(document.createElement('input'),{type:'file',multiple:true,id:'check'}));true"
        )
        page.set_input_files("#check", files)
        d = page.evaluate("""async()=>{
  const files=[...document.querySelector('#check').files];
  const inputs=[];
  for(const f of await expandToWorkbookFiles(files,()=>{})){let a=parseSingleWorkbook(XLSX.read(new Uint8Array(f.buffer),{type:'array'}));inputs.push([f.name,a])}
  await processFiles(files);
  let rows=[];
  for(const c of Object.values(appState.companies)){
  for(const y of getAllYears(c).sort()){
  let prev=farmPrevYear(c,y);scInitState(c,y,prev);
  let scores={};
  for(const [k,p] of Object.entries(FARM_PROFILES)){
  appState.farmProfile=k;invalidateCaches();
  let fact=calcFarmScore(c,y,prev);
  scores[k]={fact,scenario:calcFarmScore(c,y,prev,null,scOverrides())?.finalScore??null,rec:fact?buildRecommendations(c,y,prev,k):null}
  }
  rows.push({inn:c.info.inn,y,issue:farmDataIssue(c,y),scores,raw:calcFinancials(c,y,prev)})
  }}
  return {good:Object.fromEntries(INDICATOR_DEFS.map(i=>[i.key,i.good])),inputs,companies:appState.companies,profiles:FARM_PROFILES,rows}
 }""")
        expected = json.loads(args.baseline.read_text())
        for field in ("profiles", "inputs", "companies", "rows"):
            if d[field] != expected[field]:
                raise ValueError("Snapshot mismatch: " + field)
        audit(d)
    browser.close()
