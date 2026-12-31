/* IA 규율 공통 계산 — 첫 화면 규율 칩과 Checklist 가 이 파일 하나를 같이 쓴다 (2026-12-30).
 *
 * 1차 기준: 노트북 1대 · 대신증권 1곳 거래내역 CSV(Records 거래 데이터) + Checklist 복기 기록.
 * 체결 1회 = 같은 날·같은 종목·같은 방향(매수/매도) 주문 1건. 분할체결 여러 줄은 1회로 합친다
 *   (명세서에 주문번호가 없어 같은 날·종목·방향을 1건으로 본다). 정정은 원주문과 같은 1회, 취소·미체결은 0회.
 * 3거래일 쿨다운 = 매도일 다음 거래일부터 세어 3거래일(주말·한국 휴장일 제외)이 지난 다음 거래일부터 재매수 가능.
 * 기준일(명세서 조회 종료일, 없으면 CSV 마지막 줄 날짜)이 오늘보다 3거래일 넘게 지났으면 '일부 계좌 기준'·'판정 불가'로 보여 주고 통과로 치지 않는다.
 *
 * 이 파일에는 계좌 숫자·종목·규칙 근거가 없다. 값은 모두 암호화된 Records 데이터와 이 브라우저의 암호화된 기록에서 온다.
 */
(function (g) {
  "use strict";
  const DEF_COUNT = "체결 1회 = 같은 날·같은 종목·같은 방향 주문 1건 (분할체결은 합쳐 1회, 정정은 원주문과 같은 1회, 취소·미체결은 0회)";
  const DEF_COOL = "3거래일 쿨다운 = 매도일 다음 거래일부터 세어 3거래일(주말·한국 휴장일 제외)이 지난 다음 거래일부터 재매수 가능";
  const MAX_MONTH = 10, MAX_W = 40, COOL_TD = 3, REBUY_DROP = 0.95, STALE_TD = 3, STOP_LO = -10, STOP_HI = -8;
  const LEVW = ["레버리지", "인버스", "곱버스", "2X", "3X", "2x", "3x"];

  const norm = s => String(s || "").replace(/\s+/g, "").toLowerCase();
  const isLev = n => LEVW.some(w => String(n || "").includes(w));
  const today = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10); // 한국 날짜
  const md = d => d ? (+d.slice(5, 7)) + "/" + (+d.slice(8, 10)) : "";

  /* ---------- 거래일 달력 */
  function cal(holidays) {
    const H = new Set(holidays || []);
    const add1 = d => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10) };
    const isTD = d => { const w = new Date(d + "T00:00:00Z").getUTCDay(); return w !== 0 && w !== 6 && !H.has(d) };
    const next = d => { let x = add1(d); while (!isTD(x)) x = add1(x); return x };
    const between = (a, b) => { let n = 0, x = a; while (x < b) { x = add1(x); if (isTD(x)) n++ } return n }; // a<d<=b 거래일 수
    return { isTD, next, between };
  }
  /** 재매수 가능 첫날 */
  function release(sellDate, c) { let d = sellDate; for (let i = 0; i < COOL_TD; i++) d = c.next(d); return c.next(d) }
  /** 오늘 포함, 재매수 가능일 전까지 남은 거래일 */
  function leftTD(td, sellDate, rel, c) { if (td >= rel) return 0; let n = 0, d = td > sellDate ? td : c.next(sellDate); if (!c.isTD(d)) d = c.next(d); while (d < rel) { n++; d = c.next(d) } return n }

  /* ---------- 주문 합치기: CSV 주문 + Checklist 기록 (같은 날·종목·방향 = 1회) */
  function aliasMap(disc) {
    const m = new Map();
    ((disc && disc.orders) || []).forEach(o => { m.set(norm(o.name), norm(o.name)); if (o.label) m.set(norm(o.label), norm(o.name)) });
    ((disc && disc.holdings) || []).forEach(h => { if (!m.has(norm(h.name))) m.set(norm(h.name), norm(h.name)) });
    return m;
  }
  const canonOf = (m, name) => m.get(norm(name)) || norm(name);
  /** recs: Checklist 기록. 예시·취소·미체결은 0회. skipId: 지금 고치는 기록 */
  function merge(disc, recs, skipId) {
    const m = aliasMap(disc), out = new Map();
    ((disc && disc.orders) || []).forEach(o => {
      const k = o.date + "|" + canonOf(m, o.name) + "|" + o.side;
      out.set(k, { date: o.date, canon: canonOf(m, o.name), name: o.name, side: o.side, qty: o.qty, amount: o.amount, price: o.price, src: "csv" });
    });
    (recs || []).forEach(r => {
      if (!r || r.ex || r.filled === false || r.id === skipId || !(r.qty > 0) || !(r.price > 0)) return;
      const cn = canonOf(m, r.name), k = r.date + "|" + cn + "|" + r.side, cur = out.get(k);
      if (cur && cur.src === "csv") return;                       // 명세서에 이미 있으면 그것으로 1회
      if (cur) { cur.qty += +r.qty; cur.amount += r.qty * r.price; cur.price = cur.amount / cur.qty; return }  // 분할 기록은 합침
      out.set(k, { date: r.date, canon: cn, name: r.name, side: r.side, qty: +r.qty, amount: r.qty * r.price, price: +r.price, src: "chk" });
    });
    return { list: [...out.values()].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0), alias: m };
  }
  const monthCount = (list, ym) => list.filter(o => o.date.slice(0, 7) === ym).length;
  function lastSell(list, cn, onOrBefore) {
    let best = null;
    list.forEach(o => { if (o.side === "sell" && o.canon === cn && o.date <= onOrBefore && (!best || o.date > best.date)) best = o });
    return best;
  }

  /* ---------- 기준일 */
  function freshness(disc, td, c) {
    if (!disc || !disc.as_of) return { state: "none", lag: null, as_of: "" };
    const lag = c.between(disc.as_of, td);
    return { state: lag > STALE_TD ? "stale" : "fresh", lag, as_of: disc.as_of };
  }

  /* ---------- 첫 화면 규율 칩 */
  function chip(D, recs, td) {
    td = td || today();
    const disc = (D && D.disc) || null, c = cal(disc && disc.holidays), fr = freshness(disc, td, c);
    const { list } = merge(disc, recs);
    const part = fr.state !== "fresh";
    const items = [];
    // ① 이번 달 체결
    const n = monthCount(list, td.slice(0, 7));
    items.push({ k: "이번 달 체결", v: `${n}/${MAX_MONTH}`, tone: n >= MAX_MONTH ? "bad" : part ? "warn" : "ok",
      s: n >= MAX_MONTH ? "이번 달 더 사면 규칙 5 위반" : part ? "일부 계좌 기준" : `${MAX_MONTH - n}회 남음` });
    // ② 쿨다운 (종목별, 가장 늦게 풀리는 것)
    const last = new Map();
    list.forEach(o => { if (o.side === "sell" && (!last.has(o.canon) || o.date > last.get(o.canon).date)) last.set(o.canon, o) });
    const act = [...last.values()].map(o => ({ o, rel: release(o.date, c) })).filter(x => x.rel > td).sort((a, b) => a.rel < b.rel ? 1 : -1);
    if (act.length) {
      const x = act[0], l = leftTD(td, x.o.date, x.rel, c);
      items.push({ k: "매도 후 쿨다운", v: `${l}거래일`, tone: "bad", s: `${x.o.name} · ${md(x.rel)}부터` + (act.length > 1 ? ` 외 ${act.length - 1}종목` : "") });
    } else items.push({ k: "매도 후 쿨다운", v: "없음", tone: part ? "warn" : "ok", s: part ? "일부 계좌 기준" : "재매수 대기 종목 없음" });
    // ③ 단일 종목 최대 비중
    const tot = disc && disc.total, hs = (disc && disc.holdings) || [];
    if (!tot || !hs.length) items.push({ k: "최대 비중 40%", v: "판정 불가", tone: "warn", s: "보유 자료 없음" });
    else {
      const top = hs.slice().sort((a, b) => b.value - a.value)[0], w = top.value / tot * 100;
      items.push({ k: "최대 비중 40%", v: fr.state === "fresh" ? `${w.toFixed(0)}%` : "판정 불가", tone: fr.state === "fresh" ? (w > MAX_W ? "bad" : "ok") : "warn",
        s: `${top.name} ${w.toFixed(0)}%` + (fr.state === "fresh" ? (w > MAX_W ? " · 40% 초과" : "") : ` (${md(fr.as_of)} 기준)`) });
    }
    // ④ 데이터 기준일
    if (fr.state === "none") items.push({ k: "데이터 기준일", v: "누락", tone: "bad", s: "거래내역 CSV 없음" });
    else items.push({ k: "데이터 기준일", v: md(fr.as_of), tone: fr.state === "fresh" ? "ok" : "warn",
      s: (disc.as_of_kind === "조회 종료일" ? "조회 종료일 · " : "마지막 거래 줄 · ") + (fr.lag === 0 ? "오늘" : `${fr.lag}거래일 전`) + (fr.state === "stale" ? " · CSV 새로 넣기" : "") });
    // 머리말: 월 10회는 모든 매수를 막고, 쿨다운·비중은 그 종목만 막는다
    const allStop = n >= MAX_MONTH || fr.state === "none", warn = items.some(i => i.tone === "warn"), some = items.some(i => i.tone === "bad");
    const head = allStop ? (n >= MAX_MONTH ? "매수 불가" : "판정 불가") : warn ? "판정 불가" : some ? "일부 종목 불가" : "매수 가능";
    return { items, head, tone: allStop && n >= MAX_MONTH ? "bad" : warn || allStop || some ? "warn" : "ok", fresh: fr };
  }

  /* ---------- Checklist 숫자 게이트
   * 결과: true=지킴, false=어김, null=해당 없음, "?"=숫자가 없어 판정 불가 */
  function gate(t, D, recs, td) {
    td = td || today();
    const disc = (D && D.disc) || null, c = cal(disc && disc.holidays), fr = freshness(disc, td, c);
    const buy = t.side === "buy", num = v => v === "" || v == null || isNaN(+v) ? null : +v;
    const qty = num(t.qty), price = num(t.price), amt = (qty || 0) * (price || 0);
    const r = {}, why = {};
    // 1 레버리지: 종목명으로 자동 감지 + 직접 체크
    const lev = isLev(t.name) || !!t.lev;
    r.lev = !buy ? null : !lev; why.lev = !buy ? "매도" : lev ? (isLev(t.name) ? "종목명에 레버리지·인버스" : "레버리지로 체크함") : "일반 종목";
    // 2 미수: 금액 > 예수금이면 미수
    const cash = num(t.cash);
    if (!buy) { r.margin = null; why.margin = "매도" }
    else if (cash == null) { r.margin = "?"; why.margin = "예수금을 숫자로 넣어야 판정" }
    else { r.margin = amt <= cash; why.margin = amt <= cash ? `금액 ${won(amt)} ≤ 예수금 ${won(cash)}` : `금액 ${won(amt)} > 예수금 ${won(cash)} · ${won(amt - cash)} 미수` }
    // 3 스윙 손절·목표 (숫자 필수)
    const stop = num(t.stop), tgt = num(t.target);
    if (!buy || t.horizon === "long") { r.swing = null; why.swing = !buy ? "매도" : "1년 이상 장기 보유" }
    else if (stop == null || tgt == null || !price) { r.swing = "?"; why.swing = [stop == null ? "손절가" : "", tgt == null ? "목표가" : ""].filter(Boolean).join("·") + (price ? "를 숫자로 넣어야 통과" : "단가부터 넣기") }
    else {
      const sp = (stop / price - 1) * 100, gp = (tgt / price - 1) * 100, inR = sp >= STOP_LO - 1e-9 && sp <= STOP_HI + 1e-9;
      r.swing = inR && tgt > price;
      why.swing = `손절 ${sp.toFixed(1)}%${inR ? "" : " (-8~-10% 밖)"} · 목표 ${gp > 0 ? "+" : ""}${gp.toFixed(1)}%${tgt > price ? "" : " (단가 이하)"}`;
    }
    // 4 쿨다운
    const { list, alias } = merge(disc, recs, t.id), cn = canonOf(alias, t.name);
    if (!buy) { r.cool = null; why.cool = "매도" }
    else {
      const ls = lastSell(list, cn, t.date);
      if (!ls) { r.cool = true; why.cool = "최근 매도 없음" + (fr.state !== "fresh" ? " (일부 계좌 기준)" : "") }
      else {
        const rel = release(ls.date, c), okD = t.date >= rel, okP = price != null && price <= ls.price * REBUY_DROP + 1e-9;
        const ch = price ? (price / ls.price - 1) * 100 : null, l = leftTD(t.date, ls.date, rel, c);
        r.cool = price == null ? "?" : okD && okP;
        why.cool = `${md(ls.date)} ${Math.round(ls.price).toLocaleString("ko-KR")}원 매도 · ${okD ? `${md(rel)}부터 가능 (지남)` : `${l}거래일 남음, ${md(rel)}부터`}` +
          (ch == null ? "" : ` · 매도가 대비 ${ch > 0 ? "+" : ""}${ch.toFixed(1)}%${okP ? "" : " (-5% 이하 아님)"}`);
      }
    }
    // 5 월 체결 횟수 + 이번 매수 후 비중
    const k = t.date + "|" + cn + "|" + t.side, already = list.some(o => o.date + "|" + o.canon + "|" + o.side === k);
    const cnt = monthCount(list, (t.date || "").slice(0, 7)) + (already ? 0 : 1);
    const tot = num(t.total), held = num(t.held) || 0, w = buy && tot ? (held + amt) / tot * 100 : null;
    const okC = cnt <= MAX_MONTH, okW = w == null || w <= MAX_W + 1e-9, needAck = buy && fr.state !== "fresh" && !t.ack;
    if (!okC || !okW) r.freq = false;
    else if (buy && (!tot || needAck)) r.freq = "?";
    else r.freq = true;
    why.freq = `이번 달 ${cnt}회째${already ? " (같은 날·종목·방향 주문에 합침)" : ""}${okC ? "" : " · 10회 초과"}` +
      (!buy ? "" : !tot ? " · 계좌 총액을 넣어야 판정" : ` · 매수 후 비중 ${w.toFixed(1)}%${w > MAX_W ? " (40% 초과)" : ""}` + (needAck ? ` · ${md(fr.as_of) || "기준일 없음"} 자료라 오늘 금액 확인 필요` : ""));
    // 결론
    const ids = ["lev", "margin", "swing", "cool", "freq"];
    const bad = ids.filter(i => r[i] === false), unk = ids.filter(i => r[i] === "?");
    const ready = !!(t.name && qty > 0 && price > 0);
    let verdict;
    if (!ready) verdict = { tone: "none", t: "종목·수량·단가를 넣으면 판정해요." };
    else if (bad.length) verdict = { tone: "bad", t: buy ? "원칙상 매수 불가" : "원칙 위반 (월 10회 초과)" };
    else if (unk.length) verdict = { tone: "warn", t: "판정 불가 · 숫자를 넣어야 통과" };
    else if (!t.q) verdict = { tone: "warn", t: "마지막 확인을 체크해야 통과" };
    else verdict = { tone: "ok", t: buy ? "통과 · 5개 규칙 모두 지킴" : "통과" };
    return { checks: r, why, amount: amt, count: cnt, weight: w, bad, unk, verdict, fresh: fr };
  }

  function won(v) {
    if (v == null || isNaN(v)) return "–";
    const s = v < 0 ? "-" : "", a = Math.abs(Math.round(v));
    if (a >= 1e8) { const e = Math.floor(a / 1e8), m = Math.round((a % 1e8) / 1e4); return s + e + "억" + (m ? " " + m.toLocaleString("ko-KR") + "만" : "") + "원" }
    if (a >= 1e4) return s + Math.round(a / 1e4).toLocaleString("ko-KR") + "만원";
    return s + a.toLocaleString("ko-KR") + "원";
  }

  /* ---------- 키·저장소 (잠금 해제된 경우에만 값이 나옴) */
  const b64 = s => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
  const storeKey = mode => mode === "srv" ? "chk.v1" : "chk.v1.pub";
  async function readStore(KEY, mode) {
    const raw = localStorage.getItem(storeKey(mode));
    if (!raw) return { trades: [], exOff: false };
    const blob = JSON.parse(raw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(blob.iv) }, KEY, b64(blob.ct));
    const st = JSON.parse(new TextDecoder().decode(pt)); st.trades = st.trades || []; return st;
  }
  /** 비밀번호를 묻지 않고 열 수 있으면 {KEY, D}. 노트북: 로그인 쿠키, 공개 사본: 30분 안에 연 키 */
  async function quietUnlock(mode, encUrl) {
    try {
      if (mode === "srv") {
        const o = { credentials: "same-origin", cache: "no-store" };
        const [k, d] = await Promise.all([fetch("/vault/api/ckey", o), fetch("/vault/api/data", o)]);
        if (!k.ok || !d.ok) return null;
        const KEY = await crypto.subtle.importKey("raw", b64((await k.json()).k), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
        return { KEY, D: await d.json() };
      }
      const v = JSON.parse(sessionStorage.getItem("vk") || "null");
      if (!v || Date.now() - v.at > 18e5) return null;
      const r = await fetch((encUrl || "r.enc.json") + "?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) return null;
      const blob = await r.json(); if (blob.salt !== v.salt) return null;
      const KEY = await crypto.subtle.importKey("raw", b64(v.k), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(blob.iv) }, KEY, b64(blob.ct));
      return { KEY, D: JSON.parse(new TextDecoder().decode(pt)) };
    } catch (e) { return null }
  }

  g.IADisc = { DEF_COUNT, DEF_COOL, MAX_MONTH, MAX_W, isLev, norm, today, md, won, cal, release, leftTD, merge, monthCount, lastSell,
    freshness, chip, gate, readStore, storeKey, quietUnlock };
})(window);
