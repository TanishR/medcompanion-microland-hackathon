function drawRoundedRect(ctx, x, y, w, h, r) {
  if (h <= 0) return;
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fill();
}

export function drawAdherenceChart(canvas, days) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 320;
  const cssHeight = 190;
  canvas.width = cssWidth * dpr;
  canvas.height = cssHeight * dpr;
  ctx.scale(dpr, dpr);

  const styles = getComputedStyle(document.documentElement);
  const textColor = styles.getPropertyValue("--text-muted").trim() || "#4b5563";
  const barColor = styles.getPropertyValue("--accent").trim() || "#0f766e";
  const trackColor = styles.getPropertyValue("--surface-2").trim() || "#eef2f6";

  const padTop = 26;
  const padBottom = 34;
  const padX = 8;
  const chartHeight = cssHeight - padTop - padBottom;
  const slotWidth = (cssWidth - padX * 2) / days.length;
  const barWidth = Math.min(32, slotWidth * 0.56);

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = reduced ? 0 : 300;
  const start = performance.now();

  const renderFrame = (now) => {
    const rawT = duration === 0 ? 1 : Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - rawT, 3);

    ctx.clearRect(0, 0, cssWidth, cssHeight);
    ctx.font = "600 13px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";

    days.forEach((day, idx) => {
      const cx = padX + slotWidth * idx + slotWidth / 2;
      const x = cx - barWidth / 2;

      ctx.fillStyle = trackColor;
      drawRoundedRect(ctx, x, padTop, barWidth, chartHeight, 8);

      const fillH = Math.round((day.pct / 100) * chartHeight * eased);
      if (fillH > 0) {
        ctx.fillStyle = barColor;
        drawRoundedRect(ctx, x, padTop + chartHeight - fillH, barWidth, fillH, 8);
      }

      ctx.fillStyle = textColor;
      ctx.fillText(`${day.pct}%`, cx, padTop - 8);
      ctx.fillText(day.label, cx, cssHeight - 10);
    });

    if (rawT < 1) {
      requestAnimationFrame(renderFrame);
    }
  };

  requestAnimationFrame(renderFrame);
}
