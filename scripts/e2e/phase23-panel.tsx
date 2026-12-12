import { createRoot } from "react-dom/client";
import { VerdictPanel } from "@/components/dashboard/VerdictPanel";
import { useDashboard } from "@/lib/dashboard-store";
import { useVerdictOverlay } from "@/lib/verdict-overlay-store";
import { VerdictOverlayPrimitive } from "@/lib/chart-engine/verdict-overlay";

useDashboard.setState({tf:"5m",selected:{venue:"binance",symbol:"BTC/USDT:USDT",name:"BTC",assetClass:"crypto",marketType:"perp"}});
const canvas=document.querySelector("canvas")!;
canvas.width=Math.min(760,innerWidth-30);
const ctx=canvas.getContext("2d")!;
useVerdictOverlay.subscribe(s=>{
  const items=s.items.filter(i=>s.on&&!s.hidden.includes(i.id));
  const prices=s.items.flatMap(i=>i.price?[i.price]:i.points?.map(p=>p.price)??[]);
  const lo=Math.min(...prices), hi=Math.max(...prices);
  const primitive=new VerdictOverlayPrimitive({
    overlay:()=>({items,from:s.from}),
    index:()=>0,
    colors:()=>({muted:"#bbbbbb",ink:"#ffffff",accent:"#3388ff",up:"#00ff00",down:"#ff0000"}),
    mapper:()=>({width:canvas.width,height:400,tfMs:300000,x:t=>canvas.width-125+(t-s.from)/300000*2,y:p=>360-320*(p-lo)/Math.max(hi-lo,.01)})
  });
  ctx.clearRect(0,0,canvas.width,400);
  primitive.paneViews()[0].renderer().draw({useMediaCoordinateSpace:f=>f({context:ctx})});
  canvas.dataset.layers=items.map(i=>i.group).join(",");
});
createRoot(document.querySelector("main")!).render(<VerdictPanel/>);
