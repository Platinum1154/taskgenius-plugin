import type { Plugin } from "chart.js";
import { getIcon } from "obsidian";
import { isLucideIcon } from "./icon-suggest-modal";

/** Paint on the chart itself so resizing and image exports keep the state icons. */
export function heatmapStateIcons(icons: string[], color: string): Plugin<"matrix"> {
 const images = new Map<string, HTMLImageElement | null>();
 let alive = true;
 return {
  id: "habits-state-icons",
  afterDatasetsDraw(chart) {
   if (!alive) return;
   const elements = chart.getDatasetMeta(0).data;
   const ctx = chart.ctx;
   const view = chart.canvas.ownerDocument.defaultView;
   ctx.save();
   ctx.fillStyle = color;
   ctx.textAlign = "center";
   ctx.textBaseline = "middle";
   icons.forEach((icon, index) => {
    const cell = elements[index] as unknown as { width: number; height: number; getCenterPoint(): { x: number; y: number } } | undefined;
    if (!icon || !cell) return;
    const center = cell.getCenterPoint();
    const size = Math.min(22, cell.width - 2, cell.height - 2);
    if (!Number.isFinite(size) || size <= 0) return;
    if (!isLucideIcon(icon)) {
     ctx.font = `${size}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
     ctx.fillText(icon, center.x, center.y);
     return;
    }
    if (!images.has(icon)) {
     const original = getIcon(icon);
     if (!original || !view) { images.set(icon, null); return; }
     const svg = original.cloneNode(true) as SVGSVGElement;
     svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
     svg.setAttribute("width", "24"); svg.setAttribute("height", "24");
     svg.setAttribute("color", color); svg.setAttribute("stroke", color);
     const image = new view.Image();
     images.set(icon, image);
     image.onload = () => { if (alive && chart.ctx) chart.draw(); };
     image.onerror = () => { images.set(icon, null); if (alive && chart.ctx) chart.draw(); };
     image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new view.XMLSerializer().serializeToString(svg))}`;
    }
    const image = images.get(icon);
    if (image?.complete && image.naturalWidth > 0) ctx.drawImage(image, center.x - size / 2, center.y - size / 2, size, size);
   });
   ctx.restore();
  },
  afterDestroy() {
   alive = false;
   for (const image of images.values()) if (image) { image.onload = null; image.onerror = null; }
   images.clear();
  },
 };
}
