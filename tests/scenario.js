// Выполняется в контексте приложения, как и сценарий пользователя.
data => {
    const assert = (ok, where) => { if (!ok) throw Error(where); };
    const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
    const click = selector => document.querySelector(selector).click();
    const enter = (code, value) => {
        const input = document.querySelector('[data-scinput="'+code+'"]');
        input.value = value;
        input.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
    };
    const reset = () => click('[data-action="scenario-reset"]');
    const cases = [{}, {2024:0,2025:0}, {2024:160,2025:200}, {2024:160}, {2025:200}];
    const scores = [];
    for (const [i, values] of cases.entries()) {
        const inn = 'f9-'+i;
        const c = {info:{inn,name:inn},data:structuredClone(data)};
        c.data['Баланс'].values[1230] = values;
        const original = JSON.stringify(c.data);
        appState.companies[inn] = c;
        appState.currentInn = inn;
        renderScenario();
        const farm = ov => calcFarmScore(c,'2025','2024',null,ov);
        const report = delta => rbScenarioOverrides(c,'2025',delta);
        const fact = farm();
        scores.push(fact.finalScore);
        const amount = () => document.querySelector('[data-scabs="1230"]').textContent;
        const check = () => {
            assert(amount() === String(values[2025] ?? ''), 'display '+i);
            if (values[2025] == null) {
                assert(!document.querySelector('[data-scinput="1230"]').placeholder, 'placeholder');
                assert(!document.querySelector('[data-scnow="RTR"]').textContent, 'empty RTR');
                assert(!document.querySelector('[data-scrf="RTR"]').textContent, 'empty fact');
            }
            for (const ov of [scOverrides(), report({})]) {
                assert(equal(fact,farm(ov)), 'FARM mismatch '+i);
                assert(equal(calcFinancials(c,'2025','2024'),calcFinancials(c,'2025','2024',ov)), 'ratios '+i);
            }
        };
        check();
        click('[data-action="scenario-mode"][data-mode="manual"]');
        enter('1200','800');
        assert(scOverrides()['1200']===800 && !('1230' in scOverrides()), 'other driver');
        enter('1230','0');
        assert(amount()==='0','visible zero');
        if (values[2025] == null) assert(scOverrides()['1230']===0,'explicit zero');
        enter('1230','175');
        assert(scOverrides()['1230']===175,'manual');
        reset();
        check();
        click('[data-action="scenario-mode"][data-mode="auto"]');
        scStep('1200',1);
        assert(scOverrides()['1200']===735,'auto');
        reset();
        const block = rbScenarioBlockHTML(c,'2025','2024');
        for (const [key,preset] of Object.entries(SC_PRESETS)) {
            click('[data-action="scenario-preset"][data-preset="'+key+'"]');
            const ov = report(preset.delta);
            assert(equal(scOverrides(),ov) && equal(farm(scOverrides()),farm(ov)), 'preset '+key);
            assert(block.includes('>'+farm(ov).finalScore.toFixed(1)+'</span>'),'report '+key);
            if (values[2025]==null) assert(!('1230' in ov),'missing in preset');
            reset();
            check();
        }
        assert(original===JSON.stringify(c.data),'source changed');
    }
    const updated = appState.companies[appState.currentInn];
    click('[data-action="scenario-mode"][data-mode="manual"]');
    enter('1230','300');
    renderScenario();
    assert(scOverrides()['1230']===300,'unchanged data');
    delete updated.data['Баланс'].values[1230]['2025'];
    invalidateCaches();
    renderScenario();
    assert(SC.missing.has('1230') && !('1230' in scOverrides()),'updated data');
    for (const code of [...SC_ALL_CODES,'1600','4100']) {
        const c = {info:{inn:'missing-'+code},data:structuredClone(data)};
        delete c.data[SC_CODE_FORM[code]].values[code];
        scInitState(c,'2025','2024');
        assert(!Object.keys(scOverrides()).length && !Object.keys(rbScenarioOverrides(c,'2025',{})).length,code);
        assert(!(code in rbScenarioOverrides(c,'2025',SC_PRESETS.neg.delta)), 'preset '+code);
    }
    return scores;
}
