import { useEffect, useMemo, useRef } from 'react'
import { init, use } from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { AriaComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

use([AriaComponent, GridComponent, LegendComponent, TooltipComponent, BarChart, LineChart, CanvasRenderer])
const colors = ['#bc2835', '#a46b0a', '#087e72']

export function Chart({ labels, series, title, type = 'line', unit = '', accessibleSummary }) {
  const element = useRef(null)
  const options = useMemo(() => ({
    animation: false,
    color: colors,
    aria: { enabled: true },
    textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: '#34445a' },
    grid: { top: 38, left: 42, right: 20, bottom: 34 },
    tooltip: { trigger: 'axis', renderMode: 'richText', valueFormatter: value => `${value}${unit}` },
    legend: { top: 0, show: series.length > 1, selectedMode: false },
    xAxis: { type: 'category', data: labels, axisTick: { show: false },
      axisLine: { lineStyle: { color: '#c5d0db' } }, axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', minInterval: unit ? undefined : 1,
      splitLine: { lineStyle: { color: '#e8edf2' } } },
    series: series.map(({ values, name, color }, index) => ({
      type, name, data: values, symbolSize: 7, barMaxWidth: 60,
      itemStyle: { color }, lineStyle: { width: 2, color, type: index % 2 ? 'dashed' : 'solid' },
      emphasis: { focus: 'series' },
    })),
  }), [labels, series, type, unit])
  useEffect(() => {
    const target = element.current
    const chart = init(target)
    chart.setOption(options)
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(target)
    return () => { observer.disconnect(); chart.dispose() }
  }, [options])
  return <figure className="chart-figure">
    <div ref={element} className="chart" role="img" aria-label={title} />
    {accessibleSummary && <figcaption className="sr-only">{accessibleSummary}</figcaption>}
  </figure>
}
