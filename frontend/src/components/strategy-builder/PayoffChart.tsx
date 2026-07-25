// Strategy payoff chart (README §4.2 Payoff Graph). Dual-axis ECharts:
//   - left  Y: Profit/Loss (₹) — a neutral payoff line over two sign-clipped
//     area series (green fill ≥0, red fill <0, both origin at the zero baseline),
//   - right Y: Open Interest, semi-transparent Call (pink) & Put (green) bars,
//   - "On Expiry" solid line + "On Target Date" dashed projection line,
//   - markLines for current price, breakevens, and ±1/±2 SD.
// Follows the OpenInterestChart/MaxPainChart theme + tooltip-pref conventions;
// the instance is mutated in place on refresh (never remounted).

import { useCallback, useEffect, useMemo, useRef } from 'react'
import * as echarts from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import {
  DataZoomComponent,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import EChartsReactCore from 'echarts-for-react/esm/core'
import type EChartsReactCoreType from 'echarts-for-react/esm/core'
import type { EChartsOption } from 'echarts'
import { useTheme } from '../../lib/useTheme'
import { callPutColors, usePreferences } from '../../lib/usePreferences'
import type { SDBand } from '../../lib/strategy'

export interface OiOverlayPoint {
  strike: number
  callOi: number | null
  putOi: number | null
}

interface Props {
  prices: number[]
  expiry: number[]
  target: number[]
  currentPrice: number
  breakevens: number[]
  sdBands: SDBand[]
  oi: OiOverlayPoint[]
  targetPrice?: number
  showOi: boolean
  height?: number
}

function chromeFor(isDark: boolean) {
  return isDark
    ? { canvas: '#0b0f17', grid: 'rgba(148,163,184,0.13)', zero: 'rgba(148,163,184,0.5)', axisText: '#94a3b8', tipBg: 'rgba(15,23,42,0.96)', tipBorder: 'rgba(148,163,184,0.28)', tipText: '#e2e8f0' }
    : { canvas: '#ffffff', grid: 'rgba(100,116,139,0.14)', zero: 'rgba(100,116,139,0.45)', axisText: '#64748b', tipBg: 'rgba(255,255,255,0.97)', tipBorder: 'rgba(100,116,139,0.22)', tipText: '#334155' }
}

const PROFIT = '#16a34a'
const LOSS = '#ef4444'

export function PayoffChart({
  prices,
  expiry,
  target,
  currentPrice,
  breakevens,
  sdBands,
  oi,
  targetPrice,
  showOi,
  height = 340,
}: Props) {
  const chartRef = useRef<EChartsReactCoreType>(null)
  const { isDark } = useTheme()
  const { showChartTooltip } = usePreferences()
  const { call: callColor, put: putColor } = callPutColors(usePreferences().callPutScheme)

  const buildOption = useCallback((): EChartsOption => {
    const C = chromeFor(isDark)
    const fontFamily = getComputedStyle(document.body).fontFamily
    const expiryData = prices.map((p, i) => [p, expiry[i]] as [number, number])
    // Sign-clipped copies drive the green (≥0) / red (<0) area shading without a
    // fragile visualMap gradient (which crashes on degenerate axes).
    const posArea = prices.map((p, i) => [p, Math.max(0, expiry[i])] as [number, number])
    const negArea = prices.map((p, i) => [p, Math.min(0, expiry[i])] as [number, number])
    const targetData = target.length ? prices.map((p, i) => [p, target[i]] as [number, number]) : []

    const callBars = showOi ? oi.filter((o) => o.callOi != null).map((o) => [o.strike, o.callOi] as [number, number]) : []
    const putBars = showOi ? oi.filter((o) => o.putOi != null).map((o) => [o.strike, o.putOi] as [number, number]) : []

    const markLineData: Record<string, unknown>[] = [
      {
        xAxis: currentPrice,
        lineStyle: { color: C.axisText, width: 1.25, type: 'solid' },
        label: { show: true, position: 'insideEndTop', formatter: `Current: ${Math.round(currentPrice)}`, color: '#fff', backgroundColor: '#1e293b', padding: [3, 6], borderRadius: 4, fontSize: 10, fontWeight: 600 },
      },
      ...breakevens.map((be) => ({
        xAxis: be,
        lineStyle: { color: '#f59e0b', width: 1, type: [4, 4] as number[] },
        label: { show: true, position: 'insideEndBottom', formatter: `BE ${Math.round(be)}`, color: '#b45309', fontSize: 9, fontWeight: 600 },
      })),
      ...sdBands.flatMap((b) => [
        { xAxis: b.lower, lineStyle: { color: C.grid, width: 1, type: [2, 4] as number[] }, label: { show: true, position: 'insideEndBottom', formatter: `-${b.sd}SD`, color: C.axisText, fontSize: 9 } },
        { xAxis: b.upper, lineStyle: { color: C.grid, width: 1, type: [2, 4] as number[] }, label: { show: true, position: 'insideEndBottom', formatter: `${b.sd}SD`, color: C.axisText, fontSize: 9 } },
      ]),
    ]
    if (targetPrice != null) {
      markLineData.push({
        xAxis: targetPrice,
        lineStyle: { color: '#3b82f6', width: 1.25, type: [5, 3] as number[] },
        label: { show: true, position: 'insideEndTop', formatter: `Target: ${Math.round(targetPrice)}`, color: '#fff', backgroundColor: '#3b82f6', padding: [3, 6], borderRadius: 4, fontSize: 10, fontWeight: 600 },
      })
    }

    return {
      backgroundColor: C.canvas,
      animationDuration: 300,
      animationDurationUpdate: 300,
      textStyle: { fontFamily },
      grid: { left: 8, right: 8, top: 26, bottom: 40, containLabel: true },
      tooltip: {
        show: showChartTooltip,
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: C.grid } },
        backgroundColor: C.tipBg,
        borderColor: C.tipBorder,
        borderWidth: 1,
        padding: [8, 10],
        textStyle: { color: C.tipText, fontSize: 12 },
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params]
          const price = Number((list[0] as { axisValue?: number }).axisValue)
          const find = (name: string) => list.find((p) => (p as { seriesName?: string }).seriesName === name) as { value?: [number, number] } | undefined
          const exp = find('On Expiry')?.value?.[1]
          const tgt = find('On Target Date')?.value?.[1]
          const pnlRow = (label: string, v: number | undefined) =>
            v == null
              ? ''
              : `<div style="display:flex;justify-content:space-between;gap:16px"><span>${label}</span><span style="font-weight:700;color:${v >= 0 ? PROFIT : LOSS}">₹${Math.round(v).toLocaleString('en-IN')}</span></div>`
          return `<div style="min-width:170px"><div style="font-weight:700;margin-bottom:4px">Underlying: ${Math.round(price).toLocaleString('en-IN')}</div>${pnlRow('On Expiry', exp)}${pnlRow('On Target', tgt)}</div>`
        },
      },
      xAxis: {
        type: 'value',
        scale: true,
        axisLine: { lineStyle: { color: C.grid } },
        axisLabel: { color: C.axisText, fontSize: 10, formatter: (v: number) => Math.round(v).toLocaleString('en-IN') },
        splitLine: { show: false },
      },
      yAxis: [
        {
          type: 'value',
          name: 'Profit / loss',
          nameTextStyle: { color: C.axisText, fontSize: 10, align: 'left' },
          axisLabel: { color: C.axisText, fontSize: 10, formatter: (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v)) },
          splitLine: { lineStyle: { color: C.grid } },
        },
        {
          type: 'value',
          name: 'Open Interest',
          nameTextStyle: { color: C.axisText, fontSize: 10, align: 'right' },
          position: 'right',
          axisLabel: { color: C.axisText, fontSize: 10, formatter: (v: number) => (v >= 1e5 ? `${(v / 1e5).toFixed(0)}L` : String(v)) },
          splitLine: { show: false },
        },
      ],
      dataZoom: [
        { type: 'inside', filterMode: 'none' },
      ],
      series: [
        {
          id: 'posArea',
          name: 'Profit',
          type: 'line',
          yAxisIndex: 0,
          data: posArea,
          showSymbol: false,
          lineStyle: { width: 0 },
          areaStyle: { color: PROFIT, opacity: 0.14, origin: 'auto' },
          silent: true,
          z: 2,
        },
        {
          id: 'negArea',
          name: 'Loss',
          type: 'line',
          yAxisIndex: 0,
          data: negArea,
          showSymbol: false,
          lineStyle: { width: 0 },
          areaStyle: { color: LOSS, opacity: 0.14, origin: 'auto' },
          silent: true,
          z: 2,
        },
        {
          id: 'expiry',
          name: 'On Expiry',
          type: 'line',
          yAxisIndex: 0,
          data: expiryData,
          showSymbol: false,
          lineStyle: { width: 2, color: '#334155' },
          z: 5,
          markLine: { silent: true, symbol: 'none', data: markLineData as never },
        },
        {
          id: 'target',
          name: 'On Target Date',
          type: 'line',
          yAxisIndex: 0,
          data: targetData,
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dashed', color: '#3b82f6' },
          z: 6,
        },
        {
          id: 'callOi',
          name: 'Call OI',
          type: 'bar',
          yAxisIndex: 1,
          data: callBars,
          barWidth: 5,
          itemStyle: { color: callColor, opacity: 0.35 },
          z: 1,
        },
        {
          id: 'putOi',
          name: 'Put OI',
          type: 'bar',
          yAxisIndex: 1,
          data: putBars,
          barWidth: 5,
          itemStyle: { color: putColor, opacity: 0.35 },
          z: 1,
        },
      ],
    }
  }, [prices, expiry, target, currentPrice, breakevens, sdBands, oi, targetPrice, showOi, isDark, showChartTooltip, callColor, putColor])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initialOption = useMemo(() => buildOption(), [])
  useEffect(() => {
    const inst = chartRef.current?.getEchartsInstance()
    if (!inst) return
    inst.setOption(buildOption(), { replaceMerge: ['series'] })
  }, [buildOption])

  const C = chromeFor(isDark)
  return (
    <div className="overflow-hidden rounded-xl" style={{ background: C.canvas }}>
      <EChartsReactCore
        ref={chartRef}
        echarts={echarts}
        option={initialOption}
        notMerge
        lazyUpdate
        shouldSetOption={() => false}
        style={{ height, width: '100%' }}
      />
    </div>
  )
}

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
  DataZoomComponent,
  CanvasRenderer,
])
