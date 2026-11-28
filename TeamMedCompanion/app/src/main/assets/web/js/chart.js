export function drawAdherenceChart(canvas, days) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 320;
  const cssHeight = 200;
  canvas.width = cssWidth * dpr;
  canvas.height = cssHeight * dpr;
  ctx.scale(dpr, dpr);

  const styles = getComputedStyle(document.documentElement);
  const textColor = styles.getPropertyValue("--text").trim() || "#111827";
  const barColor = styles.getPropertyValue("--primary-bg").trim() || "#0f4c81";
  const trackColor = styles.getPropertyValue("--border-subtle").trim() || "#d1d5db";

  ctx.clearRect(0, 0, cssWidth, cssHeight);
  const padTop = 26;
  const padBottom = 34;
  const padX = 12;
  const chartHeight = cssHeight - padTop - padBottom;
  const slotWidth = (cssWidth - padX * 2) / days.length;
  const barWidth = Math.min(34, slotWidth * 0.56);

  ctx.font = "700 14px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";

  days.forEach((day, idx) => {
    const cx = padX + slotWidth * idx + slotWidth / 2;
    const x = cx - barWidth / 2;

    ctx.fillStyle = trackColor;
    ctx.fillRect(x, padTop, barWidth, chartHeight);

    const fillH = Math.round((day.pct / 100) * chartHeight);
    if (fillH > 0) {
      ctx.fillStyle = barColor;
      ctx.fillRect(x, padTop + chartHeight - fillH, barWidth, fillH);
    }

    ctx.fillStyle = textColor;
    ctx.fillText(`${day.pct}%`, cx, padTop - 8);
    ctx.fillText(day.label, cx, cssHeight - 10);
  });
}
