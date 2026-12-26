import { formatDate, formatMeasure } from "./model.js";

const namespace = "http://www.w3.org/2000/svg";

function svgElement(name, attributes = {}, text) {
  const element = document.createElementNS(namespace, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

const weightSteps = [5, 10, 20, 25, 50, 100, 200, 250, 500];

function weightTicks(maximum) {
  const target = maximum > 0 ? maximum * 1.1 : 5;
  const step = weightSteps.find((value) => Math.ceil(target / value) <= 6) ?? 1000;
  const count = Math.max(1, Math.ceil(target / step));
  return Array.from({ length: count + 1 }, (_, index) => step * index);
}

export function chartTicks(maximum, metricKey) {
  if (metricKey === "weightKg") return weightTicks(maximum);
  const ceiling = maximum > 0 ? maximum * 1.15 : 1;
  const step = metricKey === "reps" ? Math.max(1, Math.ceil(ceiling / 4)) : ceiling / 4;
  return Array.from({ length: 5 }, (_, index) => step * index);
}

export function drawChart(container, points, metric, name) {
  const width = Math.max(220, Math.round(container.clientWidth));
  const height = 220;
  const left = 52;
  const right = width - 18;
  const top = 16;
  const bottom = height - 38;
  const chart = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${name}: ${metric.label.toLowerCase()}, ${points.length} recorded sessions. Full sets are available below.`,
  });
  const maximum = Math.max(...points.map((point) => point.value), 0);
  const ticks = chartTicks(maximum, metric.key);
  const ceiling = ticks.at(-1);
  const times = points.map((point) => Date.parse(point.date));
  const first = times[0];
  const last = times.at(-1);
  const x = (time) => first === last ? (left + right) / 2 :
    left + (time - first) / (last - first) * (right - left);
  const y = (value) => bottom - value / ceiling * (bottom - top);
  const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: metric.key === "reps" ? 0 : 1 });
  for (const value of ticks) {
    const position = y(value);
    chart.append(
      svgElement("line", { x1: left, y1: position, x2: right, y2: position, class: "chart-grid" }),
      svgElement("text", { x: left - 8, y: position + 4, "text-anchor": "end", class: "chart-axis" }, formatter.format(value)),
    );
  }
  chart.append(svgElement("text", { x: left, y: height - 9, class: "chart-axis" }, formatDate(points[0].date)));
  if (first !== last) {
    chart.append(svgElement("text", { x: right, y: height - 9, "text-anchor": "end", class: "chart-axis" }, formatDate(points.at(-1).date)));
  }
  if (points.length > 1) {
    chart.append(svgElement("polyline", {
      points: points.map((point, index) => `${x(times[index])},${y(point.value)}`).join(" "),
      class: "chart-line",
    }));
  }
  points.forEach((point, index) => {
    const label = `${formatDate(point.date)}: ${formatMeasure(point.value, metric)}. ${point.workoutName}.`;
    const circle = svgElement("circle", {
      cx: x(times[index]), cy: y(point.value), r: 5, tabindex: 0,
      class: "chart-point", "aria-label": label,
    });
    circle.append(svgElement("title", {}, label));
    chart.append(circle);
  });
  container.replaceChildren(chart);
}
