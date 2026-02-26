import React, { useState, useRef } from 'react';
import { UploadCloud, Download, Image as ImageIcon, Settings, Loader2 } from 'lucide-react';
import { Encoder } from 'modern-gif';
import workerUrl from 'modern-gif/worker?url';

const Converter: React.FC = () => {
    const [file, setFile] = useState<File | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);

    // Settings
    const [fps, setFps] = useState<number>(60);
    const [duration, setDuration] = useState<number>(3); // 3 seconds by default
    const [width, setWidth] = useState<number>(1920);
    const [isTransparent, setIsTransparent] = useState<boolean>(true);

    // Conversion state
    const [isConverting, setIsConverting] = useState(false);
    const [progress, setProgress] = useState(0);
    const [outputUrl, setOutputUrl] = useState<string | null>(null);
    const [outputBlob, setOutputBlob] = useState<Blob | null>(null);

    const imgRef = useRef<HTMLImageElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleFile(e.dataTransfer.files[0]);
        }
    };

    const detectSvgDuration = async (fileToParse: File) => {
        try {
            const text = await fileToParse.text();
            const parser = new DOMParser();
            const doc = parser.parseFromString(text, 'image/svg+xml');

            let maxDuration = 3; // Fallback default

            // 1. Check SMIL animations
            const animateElements = doc.querySelectorAll('animate, animateTransform, animateMotion');
            animateElements.forEach(el => {
                const dur = el.getAttribute('dur');
                if (dur) {
                    let parsedDur = parseFloat(dur);
                    if (dur.endsWith('ms')) parsedDur /= 1000;
                    if (!isNaN(parsedDur) && parsedDur > maxDuration) {
                        maxDuration = Math.ceil(parsedDur);
                    }
                }
            });

            // 2. Check CSS animations
            const styles = doc.querySelectorAll('style');
            styles.forEach(style => {
                const cssText = style.textContent || '';
                const regex = /([\d\.]+)(m?s)/g;
                let match;
                while ((match = regex.exec(cssText)) !== null) {
                    let parsedDur = parseFloat(match[1]);
                    if (match[2] === 'ms') parsedDur /= 1000;
                    if (!isNaN(parsedDur) && parsedDur > maxDuration) {
                        maxDuration = Math.ceil(parsedDur);
                    }
                }
            });

            // Keep inside reasonable bounds (1s to 30s)
            return Math.min(Math.max(1, maxDuration), 30);
        } catch (err) {
            console.error('Duration detection failed', err);
            return 3;
        }
    };

    const handleFile = async (selectedFile: File) => {
        if (selectedFile.type !== 'image/svg+xml') {
            alert('Must be an SVG file!');
            return;
        }
        setFile(selectedFile);
        const url = URL.createObjectURL(selectedFile);
        setPreviewUrl(url);
        setOutputUrl(null);
        setOutputBlob(null);
        setProgress(0);

        const detectedDuration = await detectSvgDuration(selectedFile);
        setDuration(detectedDuration);
    };

    const startConversion = async () => {
        if (!previewUrl || !imgRef.current || !canvasRef.current) return;

        setIsConverting(true);
        setProgress(0);
        setOutputUrl(null);
        setOutputBlob(null);

        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        const img = imgRef.current;

        // Reset animation by re-assigning src to guarantee frame 0
        img.src = previewUrl;

        if (!ctx) {
            setIsConverting(false);
            return;
        }

        const naturalWidth = img.naturalWidth || width;
        const naturalHeight = img.naturalHeight || width;
        const aspect = naturalHeight / naturalWidth;

        // Scale canvas to user width setting
        canvas.width = width;
        canvas.height = Math.round(width * aspect);

        const frameCount = fps * duration;
        const delay = 1000 / fps;
        const frames: any[] = [];

        // Capture loop
        const captureFrame = (currentFrame: number) => {
            return new Promise<void>((resolve) => {
                setTimeout(() => {
                    ctx.clearRect(0, 0, canvas.width, canvas.height);

                    if (!isTransparent) {
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, canvas.width, canvas.height);
                    }

                    // Drawing SVG
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

                    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    frames.push({ data: imageData.data as any, delay });

                    setProgress((currentFrame / frameCount) * 50); // First 50% is capturing
                    resolve();
                }, delay);
            });
        };

        // Wait slightly at the beginning for image to paint
        await new Promise(r => setTimeout(r, 100));

        for (let i = 1; i <= frameCount; i++) {
            await captureFrame(i);
        }

        // Now encode to GIF
        try {
            const encoder = new Encoder({
                width: canvas.width,
                height: canvas.height,
                workerUrl
                // format defaults to arrayBuffer
            });

            setProgress(50);

            let processedFrames = 0;
            for (const frame of frames) {
                await encoder.encode(frame);
                processedFrames++;
                setProgress(50 + (processedFrames / frames.length) * 40); // Next 40% is encoding to worker
            }

            const gifArrayBuffer = await encoder.flush('arrayBuffer');

            // Re-wrap to ensure the MIME type is correctly set
            const gifBlob = new Blob([gifArrayBuffer as ArrayBuffer], { type: 'image/gif' });

            setOutputBlob(gifBlob);
            setOutputUrl(URL.createObjectURL(gifBlob));
            setProgress(100);
        } catch (err) {
            console.error(err);
            alert('Error encoding GIF!');
        }

        setIsConverting(false);
    };

    const handleDownload = async () => {
        if (!outputBlob || !outputUrl) return;

        const fileName = file ? file.name.replace(/\.svg$/i, '.gif') : 'animation.gif';

        if ('showSaveFilePicker' in window) {
            try {
                const handle = await (window as any).showSaveFilePicker({
                    suggestedName: fileName,
                    types: [{
                        description: 'GIF Image',
                        accept: { 'image/gif': ['.gif'] },
                    }],
                });
                const writable = await handle.createWritable();
                await writable.write(outputBlob);
                await writable.close();
                return;
            } catch (err: any) {
                if (err.name !== 'AbortError') {
                    console.error('File System Access API error:', err);
                } else {
                    return; // User cancelled
                }
            }
        }

        // Fallback
        const a = document.createElement('a');
        a.href = outputUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    };

    return (
        <div className="workspace">
            {/* Settings / Upload Controls */}
            <div className="settings-panel">
                {!previewUrl ? (
                    <div
                        className="drop-zone"
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={handleDrop}
                        onClick={() => document.getElementById('file-upload')?.click()}
                    >
                        <UploadCloud size={48} />
                        <p>Drag and drop your SVG file here</p>
                        <p className="browse-text">or click to browse</p>
                        <input
                            id="file-upload"
                            type="file"
                            accept=".svg"
                            className="hidden"
                            onChange={(e) => e.target.files && handleFile(e.target.files[0])}
                        />
                    </div>
                ) : (
                    <div className="setting-group" style={{ background: 'rgba(0,0,0,0.2)', padding: '1rem', borderRadius: '0.5rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontSize: '0.9rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <ImageIcon size={16} />
                                {file?.name}
                            </span>
                            <button
                                onClick={() => { setPreviewUrl(null); setFile(null); setOutputUrl(null); setOutputBlob(null); }}
                                style={{ background: 'transparent', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontSize: '0.85rem' }}
                            >
                                Remove
                            </button>
                        </div>
                    </div>
                )}

                <div className="setting-group">
                    <label><Settings size={14} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Output Width (px)</label>
                    <input
                        type="number"
                        className="config-input"
                        value={width}
                        onChange={e => setWidth(Number(e.target.value))}
                        min={100}
                        max={2000}
                        disabled={isConverting}
                    />
                </div>

                <div className="setting-group" style={{ flexDirection: 'row', alignItems: 'center', gap: '0.5rem', marginTop: '0.2rem', marginBottom: '0.5rem' }}>
                    <input
                        type="checkbox"
                        id="transparent-bg"
                        checked={isTransparent}
                        onChange={(e) => setIsTransparent(e.target.checked)}
                        disabled={isConverting}
                        style={{ width: '1.2rem', height: '1.2rem', accentColor: 'var(--accent)', cursor: 'pointer' }}
                    />
                    <label htmlFor="transparent-bg" style={{ margin: 0, cursor: 'pointer', userSelect: 'none' }}>Transparent Background</label>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                    <div className="setting-group">
                        <label>Auto Duration (sec)</label>
                        <input
                            type="number"
                            className="config-input"
                            value={duration}
                            title="Auto-calculated from your SVG file"
                            disabled={true}
                        />
                    </div>
                    <div className="setting-group">
                        <label>FPS</label>
                        <select
                            className="config-select"
                            value={fps}
                            onChange={e => setFps(Number(e.target.value))}
                            disabled={isConverting}
                        >
                            <option value={15}>15 FPS (Small)</option>
                            <option value={30}>30 FPS (Smooth)</option>
                            <option value={60}>60 FPS (Ultra)</option>
                        </select>
                    </div>
                </div>

                {isConverting ? (
                    <div className="progress-container">
                        <div className="progress-bar">
                            <div className="progress-fill" style={{ width: `${progress}%` }}></div>
                        </div>
                        <div className="progress-text">
                            <span>{progress < 50 ? 'Capturing Frames...' : 'Encoding GIF...'}</span>
                            <span>{Math.round(progress)}%</span>
                        </div>
                    </div>
                ) : (
                    <button
                        className="btn"
                        onClick={startConversion}
                        disabled={!previewUrl || isConverting}
                    >
                        {isConverting ? <Loader2 className="animate-spin" /> : 'Convert to GIF'}
                    </button>
                )}

                {outputUrl && (
                    <button
                        onClick={handleDownload}
                        className="btn btn-secondary"
                    >
                        <Download size={20} /> Download GIF
                    </button>
                )}
            </div>

            {/* Preview Area */}
            <div className="preview-container">
                {!previewUrl ? (
                    <p style={{ color: 'var(--text-muted)' }}>Preview will appear here</p>
                ) : (
                    <>
                        {/* The source SVG */}
                        <img
                            ref={imgRef}
                            src={previewUrl}
                            alt="SVG Preview"
                            style={{ display: outputUrl ? 'none' : 'block', width: '100%', height: '100%', objectFit: 'contain' }}
                        />
                        {/* The resulting GIF */}
                        {outputUrl && (
                            <img src={outputUrl} alt="GIF Result" />
                        )}
                        {/* Hidden canvas for capturing */}
                        <canvas ref={canvasRef} style={{ display: 'none' }} />
                    </>
                )}
            </div>
        </div>
    );
};

export default Converter;
