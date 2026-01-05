
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ImageProcessingConfig, SamplingMode } from './types';

const App: React.FC = () => {
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [config, setConfig] = useState<ImageProcessingConfig>({ 
    bg: { base: '#ffffff', target: '#ffffff', isTransparent: false },
    fg: { base: '#000000', target: '#000000', isTransparent: false }
  });
  const [samplingMode, setSamplingMode] = useState<SamplingMode>('none');
  const [tolerance, setTolerance] = useState<number>(50); // 优化默认容差
  const [softness, setSoftness] = useState<number>(15); // 优化默认羽化值 (黄金区间起始)
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement>(null);
  const imageObjRef = useRef<HTMLImageElement | null>(null);

  const hexToRgb = (hex: string) => {
    const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    return result ? {
      r: parseInt(result[1], 16),
      g: parseInt(result[2], 16),
      b: parseInt(result[3], 16)
    } : { r: 0, g: 0, b: 0 };
  };

  const rgbToHex = (r: number, g: number, b: number) => {
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    return "#" + ((1 << 24) + (clamp(r) << 16) + (clamp(g) << 8) + clamp(b)).toString(16).slice(1);
  };

  const getPixel = (data: Uint8ClampedArray, x: number, y: number, width: number) => {
    const i = (Math.floor(y) * width + Math.floor(x)) * 4;
    return { r: data[i], g: data[i+1], b: data[i+2], a: data[i+3] };
  };

  const autoDetectColors = (ctx: CanvasRenderingContext2D, width: number, height: number) => {
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;

    const corners = [
      getPixel(data, 0, 0, width),
      getPixel(data, width - 1, 0, width),
      getPixel(data, 0, height - 1, width),
      getPixel(data, width - 1, height - 1, width),
    ];
    const avgBg = corners.reduce((acc, curr) => ({
      r: acc.r + curr.r / corners.length,
      g: acc.g + curr.g / corners.length,
      b: acc.b + curr.b / corners.length
    }), { r: 0, g: 0, b: 0 });

    const detectedBgHex = rgbToHex(avgBg.r, avgBg.g, avgBg.b);

    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.min(width, height) * 0.15;
    let maxDist = -1;
    let detectedFgHex = "#000000";

    for (let x = centerX - radius; x < centerX + radius; x += 10) {
      for (let y = centerY - radius; y < centerY + radius; y += 10) {
        const p = getPixel(data, x, y, width);
        const dist = Math.sqrt(Math.pow(p.r - avgBg.r, 2) + Math.pow(p.g - avgBg.g, 2) + Math.pow(p.b - avgBg.b, 2));
        if (dist > maxDist) {
          maxDist = dist;
          detectedFgHex = rgbToHex(p.r, p.g, p.b);
        }
      }
    }

    setConfig({
      bg: { base: detectedBgHex, target: detectedBgHex, isTransparent: false },
      fg: { base: detectedFgHex, target: detectedFgHex, isTransparent: false }
    });
  };

  const renderProcessedImage = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imageObjRef.current;
    if (!canvas || !img) return;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
    }

    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    const bBg = hexToRgb(config.bg.base);
    const bFg = hexToRgb(config.fg.base);
    const tBg = hexToRgb(config.bg.target);
    const tFg = hexToRgb(config.fg.target);

    const softRange = Math.max(0.5, softness);

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i+1], b = data[i+2], a = data[i+3];

      const dBg = Math.sqrt(Math.pow(r - bBg.r, 2) + Math.pow(g - bBg.g, 2) + Math.pow(b - bBg.b, 2));
      const dFg = Math.sqrt(Math.pow(r - bFg.r, 2) + Math.pow(g - bFg.g, 2) + Math.pow(b - bFg.b, 2));

      const getWeight = (dist: number, tol: number) => {
        if (dist < tol - softRange) return 1;
        if (dist > tol + softRange) return 0;
        // 使用简单的余弦插值会让边缘更丝滑
        const mu = (dist - (tol - softRange)) / (softRange * 2);
        return (1 + Math.cos(Math.PI * mu)) / 2;
      };

      const wBg = getWeight(dBg, tolerance);
      const wFg = getWeight(dFg, tolerance);

      if (wBg > 0 && wBg >= wFg) {
        if (config.bg.isTransparent) {
          data[i + 3] = a * (1 - wBg);
        } else {
          data[i] = r * (1 - wBg) + tBg.r * wBg;
          data[i + 1] = g * (1 - wBg) + tBg.g * wBg;
          data[i + 2] = b * (1 - wBg) + tBg.b * wBg;
        }
      } else if (wFg > 0) {
        if (config.fg.isTransparent) {
          data[i + 3] = a * (1 - wFg);
        } else {
          data[i] = r * (1 - wFg) + tFg.r * wFg;
          data[i + 1] = g * (1 - wFg) + tFg.g * wFg;
          data[i + 2] = b * (1 - wFg) + tFg.b * wFg;
        }
      }
    }
    ctx.putImageData(imageData, 0, 0);
  }, [config, tolerance, softness]);

  useEffect(() => {
    renderProcessedImage();
  }, [renderProcessedImage]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const base64 = event.target?.result as string;
        setOriginalImage(base64);
        const img = new Image();
        img.src = base64;
        img.onload = () => {
          imageObjRef.current = img;
          const sCanvas = sourceCanvasRef.current;
          if (sCanvas) {
            sCanvas.width = img.naturalWidth;
            sCanvas.height = img.naturalHeight;
            const sCtx = sCanvas.getContext('2d');
            if (sCtx) {
              sCtx.drawImage(img, 0, 0);
              autoDetectColors(sCtx, img.naturalWidth, img.naturalHeight);
            }
          }
        };
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSourceClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (samplingMode === 'none') return;
    const canvas = sourceCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (canvas.width / rect.width);
    const y = (e.clientY - rect.top) * (canvas.height / rect.height);
    const ctx = canvas.getContext('2d');
    const pixel = ctx?.getImageData(x, y, 1, 1).data;
    if (pixel) {
      const hex = rgbToHex(pixel[0], pixel[1], pixel[2]);
      setConfig(prev => ({
        ...prev,
        [samplingMode]: { ...prev[samplingMode], base: hex, target: hex }
      }));
      setSamplingMode('none');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 md:py-12 bg-slate-50 min-h-screen">
      <header className="text-center mb-10">
        <h1 className="text-4xl md:text-5xl font-black text-slate-900 mb-2 tracking-tight">
          Smooth <span className="text-indigo-600">Masker</span>
        </h1>
        <p className="text-slate-500 font-medium">边缘自适应抗锯齿 • 智能本地处理</p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white rounded-[2rem] p-6 shadow-xl border border-slate-100">
            <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">1. 载入原始图片</h2>
            <button 
              onClick={() => fileInputRef.current?.click()}
              className="w-full aspect-video rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center hover:border-indigo-400 hover:bg-indigo-50 transition-all overflow-hidden relative group"
            >
              {originalImage && <img src={originalImage} className="absolute inset-0 w-full h-full object-cover opacity-10" alt="original" />}
              <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center mb-2">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M12 4v16m8-8H4" /></svg>
              </div>
              <span className="text-xs font-bold text-slate-700">{originalImage ? '更换图片' : '上传图片文件'}</span>
              <input type="file" ref={fileInputRef} onChange={handleFileChange} className="hidden" accept="image/*" />
            </button>
          </div>

          <div className="bg-white rounded-[2rem] p-6 shadow-xl border border-slate-100 space-y-6">
            <div className="flex justify-between items-center">
               <h2 className="text-xs font-bold text-slate-400 uppercase tracking-widest">2. 核心调整参数</h2>
               <button 
                  onClick={() => {
                    const sCtx = sourceCanvasRef.current?.getContext('2d');
                    if(sCtx && imageObjRef.current) autoDetectColors(sCtx, imageObjRef.current.naturalWidth, imageObjRef.current.naturalHeight);
                  }}
                  className="text-[10px] font-bold text-indigo-600 px-2 py-1 bg-indigo-50 rounded hover:bg-indigo-100 transition-colors"
               >
                 重新自动识别
               </button>
            </div>
            
            <div className={`p-4 rounded-2xl border transition-all ${config.bg.isTransparent ? 'bg-indigo-50/50 border-indigo-200 shadow-inner' : 'bg-slate-50 border-transparent'}`}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded shadow-inner" style={{ backgroundColor: config.bg.base }}></div>
                  <span className="text-sm font-bold text-slate-700">背景定义</span>
                </div>
                <label className="flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.bg.isTransparent} onChange={(e) => setConfig({...config, bg: {...config.bg, isTransparent: e.target.checked}})} />
                  <div className="w-8 h-4 bg-slate-200 rounded-full peer peer-checked:bg-indigo-600 after:content-[''] after:absolute after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:after:translate-x-4 ml-2 relative"></div>
                  <span className="ml-2 text-[10px] font-bold text-slate-400 uppercase">透明</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setSamplingMode('bg')} className={`h-10 rounded-xl flex items-center justify-center gap-2 border text-[10px] font-bold transition-all ${samplingMode === 'bg' ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white text-slate-500 border-slate-200 hover:border-indigo-300'}`}>
                  吸色
                </button>
                <div className="relative group">
                  <input type="color" value={config.bg.target} onChange={(e) => setConfig({...config, bg: {...config.bg, target: e.target.value}})} className="w-full h-10 rounded-xl cursor-pointer border-2 border-white shadow-sm p-0 overflow-hidden" />
                </div>
              </div>
            </div>

            <div className={`p-4 rounded-2xl border transition-all ${config.fg.isTransparent ? 'bg-amber-50/50 border-amber-200 shadow-inner' : 'bg-slate-50 border-transparent'}`}>
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded shadow-inner" style={{ backgroundColor: config.fg.base }}></div>
                  <span className="text-sm font-bold text-slate-700">主体定义</span>
                </div>
                <label className="flex items-center cursor-pointer">
                  <input type="checkbox" className="sr-only peer" checked={config.fg.isTransparent} onChange={(e) => setConfig({...config, fg: {...config.fg, isTransparent: e.target.checked}})} />
                  <div className="w-8 h-4 bg-slate-200 rounded-full peer peer-checked:bg-amber-600 after:content-[''] after:absolute after:bg-white after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:after:translate-x-4 ml-2 relative"></div>
                  <span className="ml-2 text-[10px] font-bold text-slate-400 uppercase">镂空</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => setSamplingMode('fg')} className={`h-10 rounded-xl flex items-center justify-center gap-2 border text-[10px] font-bold transition-all ${samplingMode === 'fg' ? 'bg-amber-600 border-amber-600 text-white shadow-md' : 'bg-white text-slate-500 border-slate-200 hover:border-amber-300'}`}>
                  吸色
                </button>
                <div className="relative group">
                  <input type="color" value={config.fg.target} onChange={(e) => setConfig({...config, fg: {...config.fg, target: e.target.value}})} className="w-full h-10 rounded-xl cursor-pointer border-2 border-white shadow-sm p-0 overflow-hidden" />
                </div>
              </div>
            </div>

            <div className="px-1 pt-2 space-y-5">
              <div>
                <div className="flex justify-between text-[10px] font-black text-slate-400 uppercase mb-3">
                  <span>识别容差 (Tolerance)</span>
                  <span className="text-indigo-600 font-mono">{tolerance}</span>
                </div>
                <input type="range" min="1" max="250" value={tolerance} onChange={(e) => setTolerance(parseInt(e.target.value))} className="w-full h-1.5 bg-slate-100 rounded-lg appearance-none cursor-pointer accent-indigo-600" />
              </div>
              
              <div>
                <div className="flex justify-between text-[10px] font-black text-slate-400 uppercase mb-2">
                  <span>羽化柔和度 (Softness - 消锯齿)</span>
                  <span className="text-emerald-600 font-mono">{softness}</span>
                </div>
                
                {/* 新增预设按钮 */}
                <div className="flex gap-2 mb-3">
                   {[
                     { label: '锐利', val: 3, color: 'hover:bg-slate-200' },
                     { label: '自然', val: 15, color: 'hover:bg-emerald-100 bg-emerald-50 text-emerald-700' },
                     { label: '柔和', val: 40, color: 'hover:bg-blue-100' }
                   ].map(p => (
                     <button 
                       key={p.label}
                       onClick={() => setSoftness(p.val)}
                       className={`flex-1 py-1 text-[9px] font-bold border rounded-md transition-all ${softness === p.val ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-100 text-slate-500 ' + p.color}`}
                     >
                       {p.label}
                     </button>
                   ))}
                </div>

                <input type="range" min="1" max="100" value={softness} onChange={(e) => setSoftness(parseInt(e.target.value))} className="w-full h-1.5 bg-slate-100 rounded-lg appearance-none cursor-pointer accent-emerald-500" />
                <p className="text-[9px] text-slate-400 mt-2 italic text-center">提示：10~25 为照片级的“黄金区间”</p>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-8">
          <div className="bg-slate-900 rounded-[3rem] p-6 md:p-8 shadow-2xl flex flex-col min-h-[650px] border border-slate-800 relative">
            <div className="flex justify-between items-center mb-6">
              <div className="flex items-center gap-3">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Antialiasing Engine</span>
                {samplingMode !== 'none' && (
                  <div className="px-3 py-1 bg-rose-500 text-white text-[10px] font-black rounded-full animate-bounce uppercase shadow-lg">
                    请在下方左图点击拾取颜色
                  </div>
                )}
              </div>
              {originalImage && (
                <button onClick={() => {
                  const link = document.createElement('a');
                  link.href = canvasRef.current?.toDataURL('image/png') || '';
                  link.download = `smooth-mask-${Date.now()}.png`;
                  link.click();
                }} className="px-8 py-2.5 bg-white text-slate-900 text-xs font-black rounded-full hover:bg-indigo-500 hover:text-white transition-all shadow-2xl active:scale-95">
                  导出超清 PNG
                </button>
              )}
            </div>

            <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-8 min-h-0">
               <div className="relative rounded-[2.5rem] bg-slate-800/20 border border-white/5 overflow-hidden flex flex-col">
                  <div className="px-5 py-3 bg-black/40 text-[9px] font-black text-slate-400 uppercase tracking-widest">源图采样 (Source)</div>
                  <div className="flex-1 flex items-center justify-center p-6">
                    {!originalImage ? (
                      <div className="text-slate-700 text-[10px] font-black uppercase tracking-widest">等待导入</div>
                    ) : (
                      <canvas ref={sourceCanvasRef} onClick={handleSourceClick} className={`max-w-full max-h-full object-contain cursor-crosshair transition-all duration-300 ${samplingMode !== 'none' ? 'ring-4 ring-indigo-500/50 scale-[1.01]' : 'opacity-70 grayscale-[20%]'}`} />
                    )}
                  </div>
               </div>

               <div className="relative rounded-[2.5rem] bg-slate-800/20 border border-white/5 overflow-hidden flex flex-col">
                  <div className="px-5 py-3 bg-black/40 text-[9px] font-black text-slate-400 uppercase tracking-widest">抗锯齿预览 (Result)</div>
                  <div className="flex-1 flex items-center justify-center p-6 relative">
                    <div className="absolute inset-0 pointer-events-none opacity-5" style={{ 
                      backgroundImage: `linear-gradient(45deg, #fff 25%, transparent 25%), linear-gradient(-45deg, #fff 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #fff 75%), linear-gradient(-45deg, transparent 75%, #fff 75%)`,
                      backgroundSize: '24px 24px'
                    }}></div>
                    {!originalImage ? (
                      <div className="text-slate-700 text-[10px] font-black uppercase tracking-widest">等待生成</div>
                    ) : (
                      <canvas ref={canvasRef} className="max-w-full max-h-full object-contain relative z-10 shadow-2xl rounded" />
                    )}
                  </div>
               </div>
            </div>
            
            <div className="mt-8 flex justify-between items-center opacity-30 px-2">
               <div className="flex gap-4">
                 <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest">Cosine Smooth Weighting</span>
                 <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest">Sub-pixel Sampling Simulation</span>
               </div>
               <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest">Powered by Canvas Core</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default App;
