/** 대시보드 집계. 시뮬레이션에 없는 값은 ASSUME에 모아 두고 화면에 '가정'으로 표시한다. */
import type { HistoryPoint } from '../data/source'
import { CRACS } from '../model/layout'
import type { HallState } from '../store'
import { GENERATOR_COUNT } from '../twin/generators'

/** 실제 값이 정해지면 여기만 바꾼다 */
export const ASSUME = {
  /** 재생에너지 조달 비율(전체 전력 대비) */
  green: [
    { name: 'PPA', share: 0.15 },
    { name: 'REC 구매', share: 0.08 },
    { name: '녹색프리미엄', share: 0.05 },
  ],
  /** 폐열 재이용 비율. 회수 설비가 없다. */
  reuse: 0,
  /** 냉각탑이 열 1kWh를 버릴 때 쓰는 물(L). 증발과 배출수를 더한 값 */
  waterPerHeat: 1.8,
  powerFactor: 0.95,
  /** 주변압기, UPS, 비상발전기의 대수와 대당 용량(MVA, MW, MW). 발전기 대수는 3D 형상을 따른다. */
  transformer: { n: 2, mva: 30 },
  ups: { n: 24, mw: 1 },
  generator: { n: GENERATOR_COUNT, mw: 2.5 },
}
/** 2023년도 국가 전력배출계수(tCO₂eq/MWh). 2025년 12월 공표 */
export const GRID_CO2 = 0.4173
/** 전력량을 열량 그대로 바꾼 값(TOE/MWh). 법정 환산은 발전 손실을 더하므로 이보다 크다. */
const TOE = 0.086
const YEAR_H = 8760

export interface SitePoint {
  t: number
  it: number
  total: number
  pue: number
}

/** 전 홀은 같은 시각에 기록되므로 순번으로 합칠 수 있다 */
export function mergeHistory(list: HistoryPoint[][]): SitePoint[] {
  const n = Math.min(...list.map((h) => h.length))
  return Array.from({ length: n }, (_, i) => {
    const it = list.reduce((a, h) => a + h[i].it, 0)
    const total = list.reduce((a, h) => a + h[i].it * h[i].pue, 0)
    return { t: list[0][i].t, it, total, pue: total / it }
  })
}

export function summarize(halls: HallState[]) {
  const sum = (f: (h: HallState) => number) => halls.reduce((a, h) => a + f(h), 0)
  const e = (k: 'it' | 'chiller' | 'fans' | 'losses' | 'cooling' | 'total') => sum((h) => h.snap.energy[k])
  const units = halls.flatMap((h) => h.snap.cracs.map((c, i) => ({ ...c, on: h.snap.controls.cracs[i].on, cap: CRACS[i].capacityKw })))
  const on = units.filter((u) => u.on)
  const avg = (f: (u: (typeof units)[number]) => number) => (on.length ? on.reduce((a, u) => a + f(u), 0) / on.length : NaN)
  const heat = units.reduce((a, u) => a + u.heat, 0)
  const energy = { it: e('it'), chiller: e('chiller'), fans: e('fans'), losses: e('losses'), cooling: e('cooling'), total: e('total') }
  return {
    ...energy,
    ...metrics(energy, heat),
    heat,
    units: units.length,
    on: on.length,
    /** 가동 중인 항온항습기의 냉각 용량(kW) */
    capacity: on.reduce((a, u) => a + u.cap, 0),
    supply: avg((u) => u.supply),
    ret: avg((u) => u.ret),
    fan: avg((u) => u.fan),
    /** 냉동기가 쓴 전력 대비 옮긴 열 */
    cop: energy.chiller ? (heat + energy.fans) / energy.chiller : NaN,
    outdoor: halls[0].snap.outdoor,
  }
}

/** 전력은 kW, 연간 값은 지금 부하가 1년 이어진다고 본 것 */
export function metrics(e: { it: number; cooling: number; total: number }, heat: number) {
  const ref = ASSUME.green.reduce((a, g) => a + g.share, 0)
  const mwh = (e.total / 1000) * YEAR_H
  const mw = e.total / 1000
  const { transformer, ups, generator, powerFactor } = ASSUME
  return {
    pue: e.total / e.it,
    ref,
    erf: ASSUME.reuse,
    /** IT 전력량 1kWh당 탄소(kg). 재생에너지로 조달한 몫은 뺀다. */
    cue: (e.total * (1 - ref) * GRID_CO2) / e.it,
    /** IT 전력량 1kWh당 물(L) */
    wue: ((heat + e.cooling) * ASSUME.waterPerHeat) / e.it,
    co2PerHour: mw * GRID_CO2,
    /** 재생에너지를 빼기 전의 연간 배출량(t) */
    co2Year: mwh * GRID_CO2,
    toeYear: mwh * TOE,
    transformerLoad: mw / powerFactor / (transformer.n * transformer.mva),
    /** 한 대가 멈췄을 때 남은 변압기의 부하율 */
    transformerN1: mw / powerFactor / ((transformer.n - 1) * transformer.mva),
    upsLoad: e.it / 1000 / (ups.n * ups.mw),
    generatorLoad: mw / (generator.n * generator.mw),
    /** 지금 부하를 감당하고 남는 발전기 대수 */
    generatorSpare: generator.n - Math.ceil(mw / generator.mw),
  }
}

export interface Rule {
  region: '국내' | '해외'
  name: string
  rule: string
  ours: string
  /** scope는 규모가 기준을 넘어 적용 대상이라는 뜻이고 좋고 나쁨은 아니다 */
  state: 'scope' | 'out' | 'good' | 'warning'
}

/** 규모 기준과 목표치를 지금 값과 견준다. 기준은 2026년 12월에 확인했다. */
export function rules(m: { it: number; total: number; pue: number; ref: number; co2Year: number; toeYear: number }): Rule[] {
  const scope = (on: boolean) => (on ? 'scope' : 'out')
  const meet = (ok: boolean) => (ok ? 'good' : 'warning')
  const man = (v: number) => (v / 10000).toFixed(1)
  return [
    { region: '국내', name: '전력계통영향평가', rule: '10MW 이상 신규 사용', ours: `${(m.total / 1000).toFixed(1)}MW`, state: scope(m.total >= 10000) },
    { region: '국내', name: '에너지다소비사업자', rule: '연 2,000TOE 이상', ours: `${man(m.toeYear)}만TOE`, state: scope(m.toeYear >= 2000) },
    { region: '국내', name: '배출권거래제', rule: '사업장 연 2.5만t 이상', ours: `${man(m.co2Year)}만t`, state: scope(m.co2Year >= 25000) },
    { region: '해외', name: 'EU 에너지효율지침', rule: 'IT 500kW 이상 매년 보고', ours: `${(m.it / 1000).toFixed(1)}MW`, state: scope(m.it >= 500) },
    { region: '해외', name: '독일 EnEfG 2027', rule: '기존 시설 PUE 1.5 이하', ours: m.pue.toFixed(2), state: meet(m.pue <= 1.5) },
    { region: '해외', name: '독일 EnEfG 2030', rule: '기존 시설 PUE 1.3 이하', ours: m.pue.toFixed(2), state: meet(m.pue <= 1.3) },
    { region: '해외', name: 'RE100 2030', rule: '재생에너지 60% 이상', ours: `${(m.ref * 100).toFixed(0)}%`, state: meet(m.ref >= 0.6) },
  ]
}
