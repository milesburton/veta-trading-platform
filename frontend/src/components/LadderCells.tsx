import { useSignal } from "@preact/signals-react";
import { COLOR } from "@veta/frontend/tokens.ts";
import { formatPrice } from "@veta/frontend/utils/formatPrice.ts";
import { useEffect, useRef } from "react";

export function PriceFlash({ value, asset }: { value: number; asset: string }) {
  const prevRef = useRef<number | null>(null);
  const flashClass = useSignal("");

  useEffect(() => {
    if (prevRef.current === null) {
      prevRef.current = value;
      return;
    }
    const dir =
      value > prevRef.current ? "flash-green" : value < prevRef.current ? "flash-red" : "";
    prevRef.current = value;
    if (!dir) return;
    flashClass.value = dir;
    const t = setTimeout(() => {
      flashClass.value = "";
    }, 400);
    return () => clearTimeout(t);
  }, [value, flashClass]);

  const colorClass =
    flashClass.value === "flash-green"
      ? "text-emerald-400"
      : flashClass.value === "flash-red"
        ? "text-red-400"
        : "text-primary";

  return (
    <span className={`tabular-nums transition-colors duration-300 ${colorClass}`}>
      {formatPrice(asset, value)}
    </span>
  );
}

export function Sparkline({
  data,
  width = 60,
  height = 28,
}: {
  data: number[];
  width?: number;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || data.length < 2) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    const isUp = data[data.length - 1] >= data[0];
    ctx.strokeStyle = isUp ? COLOR.UP : COLOR.DOWN;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < data.length; i++) {
      const x = (i / (data.length - 1)) * width;
      const y = height - ((data[i] - min) / range) * height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [data, width, height]);
  return <canvas ref={canvasRef} width={width} height={height} className="block" />;
}
