import React, { useRef, useEffect, useState, useCallback } from 'react';
import { 
  Play, Pause, Upload, Camera, Layers, Plus, Trash2, 
  Settings2, Eye, EyeOff, Download, Video, Image as ImageIcon, Circle 
} from 'lucide-react';

// --- Types ---

type BlendMode = 'normal' | 'add' | 'multiply' | 'screen' | 'overlay';
type ChannelType = 'original' | 'hsv-h' | 'hsv-s' | 'hsv-v' | 'cmyk-c' | 'cmyk-m' | 'cmyk-y' | 'cmyk-k';

interface Layer {
  id: string;
  type: ChannelType;
  blend: BlendMode;
  opacity: number;
  visible: boolean;
}

// --- Shader Sources ---

const VERTEX_SHADER = `
  attribute vec2 position;
  varying vec2 v_texCoord;
  void main() {
    // Convert -1..1 to 0..1 for texCoords, flip Y for WebGL texture coords standard
    v_texCoord = position * 0.5 + 0.5;
    v_texCoord.y = 1.0 - v_texCoord.y;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec2 v_texCoord;
  uniform sampler2D u_image;
  
  // Max layers: 8
  uniform int u_layerTypes[8];   // 0=Orig, 1=H, 2=S, 3=V, 4=C, 5=M, 6=Y, 7=K
  uniform int u_layerBlends[8];  // 0=Normal, 1=Add, 2=Multiply, 3=Screen, 4=Overlay
  uniform float u_layerOpacities[8];
  uniform int u_activeLayers;

  vec3 rgb2hsv(vec3 c) {
    vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
    vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
    vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));

    float d = q.x - min(q.w, q.y);
    float e = 1.0e-10;
    return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
  }

  vec3 getLayerColor(vec3 rgb, int type) {
    if (type == 0) return rgb;
    
    // HSV
    vec3 hsv = rgb2hsv(rgb);
    if (type == 1) return vec3(hsv.x); // Hue (grayscale)
    if (type == 2) return vec3(hsv.y); // Saturation
    if (type == 3) return vec3(hsv.z); // Value
    
    // CMYK
    float k = 1.0 - max(max(rgb.r, rgb.g), rgb.b);
    float d = 1.0 - k + 0.0001;
    float c = (1.0 - rgb.r - k) / d;
    float m = (1.0 - rgb.g - k) / d;
    float y = (1.0 - rgb.b - k) / d;
    
    if (type == 4) return vec3(c);
    if (type == 5) return vec3(m);
    if (type == 6) return vec3(y);
    if (type == 7) return vec3(k);
    
    return vec3(0.0);
  }

  vec3 blendColors(vec3 base, vec3 blend, int mode) {
    if (mode == 0) return blend; // Normal handled by mix
    if (mode == 1) return base + blend; // Add
    if (mode == 2) return base * blend; // Multiply
    if (mode == 3) return 1.0 - (1.0 - base) * (1.0 - blend); // Screen
    if (mode == 4) {
      // Overlay
      return mix(
        2.0 * base * blend,
        1.0 - 2.0 * (1.0 - base) * (1.0 - blend),
        step(0.5, base)
      );
    }
    return blend;
  }

  void main() {
    vec4 sourcePixel = texture2D(u_image, v_texCoord);
    vec3 srcRGB = sourcePixel.rgb;
    
    // Start with black background
    vec3 finalColor = vec3(0.0);
    
    // If no layers active, show original (fallback) or just black
    if (u_activeLayers == 0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    for (int i = 0; i < 8; i++) {
      if (i >= u_activeLayers) break;
      
      int type = u_layerTypes[i];
      int blend = u_layerBlends[i];
      float opacity = u_layerOpacities[i];
      
      vec3 layerRgb = getLayerColor(srcRGB, type);
      
      // Composition
      if (i == 0) {
          // Base layer
          finalColor = layerRgb * opacity;
      } else {
          vec3 blended = blendColors(finalColor, layerRgb, blend);
          finalColor = mix(finalColor, blended, opacity);
      }
    }
    
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

// --- Constants ---

const CHANNEL_OPTIONS: { label: string; value: ChannelType }[] = [
  { label: 'Original (RGB)', value: 'original' },
  { label: 'HSV - Hue', value: 'hsv-h' },
  { label: 'HSV - Saturation', value: 'hsv-s' },
  { label: 'HSV - Value', value: 'hsv-v' },
  { label: 'CMYK - Cyan', value: 'cmyk-c' },
  { label: 'CMYK - Magenta', value: 'cmyk-m' },
  { label: 'CMYK - Yellow', value: 'cmyk-y' },
  { label: 'CMYK - Key (Black)', value: 'cmyk-k' },
];

const BLEND_OPTIONS: { label: string; value: BlendMode }[] = [
  { label: 'Normal', value: 'normal' },
  { label: 'Multiply', value: 'multiply' },
  { label: 'Screen', value: 'screen' },
  { label: 'Overlay', value: 'overlay' },
  { label: 'Add', value: 'add' },
];

const DEFAULT_LAYER: Layer = {
  id: 'layer-1',
  type: 'original',
  blend: 'normal',
  opacity: 1.0,
  visible: true,
};

// --- Component ---

const VideoAnalyzer: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  
  // WebGL Refs
  const glRef = useRef<WebGLRenderingContext | null>(null);
  const programRef = useRef<WebGLProgram | null>(null);
  const textureRef = useRef<WebGLTexture | null>(null);
  const requestRef = useRef<number>();
  
  // State Refs for Loop Performance
  const layersRef = useRef<Layer[]>([DEFAULT_LAYER]);

  // Recording Refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [sourceType, setSourceType] = useState<'none' | 'video' | 'camera'>('none');
  const [layers, setLayers] = useState<Layer[]>([DEFAULT_LAYER]);
  const [error, setError] = useState<string | null>(null);

  // Sync state with ref for animation loop
  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);

  // --- WebGL Setup ---

  const initWebGL = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true }); // Required for screenshots
    if (!gl) {
      setError("WebGL not supported");
      return;
    }
    glRef.current = gl;

    // Compile Shader
    const createShader = (type: number, source: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const vs = createShader(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = createShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    
    if (!vs || !fs) return;

    const program = gl.createProgram();
    if (!program) return;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(program));
      return;
    }

    gl.useProgram(program);
    programRef.current = program;

    // Buffer Setup
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1.0, -1.0,
       1.0, -1.0,
      -1.0,  1.0,
      -1.0,  1.0,
       1.0, -1.0,
       1.0,  1.0
    ]), gl.STATIC_DRAW);

    const positionLocation = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

    // Texture Setup
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    textureRef.current = texture;
  }, []);

  useEffect(() => {
    initWebGL();
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [initWebGL]);

  // --- Render Loop ---

  const mapTypeToInt = (t: ChannelType) => {
    switch(t) {
      case 'original': return 0;
      case 'hsv-h': return 1;
      case 'hsv-s': return 2;
      case 'hsv-v': return 3;
      case 'cmyk-c': return 4;
      case 'cmyk-m': return 5;
      case 'cmyk-y': return 6;
      case 'cmyk-k': return 7;
      default: return 0;
    }
  };

  const mapBlendToInt = (b: BlendMode) => {
    switch(b) {
      case 'normal': return 0;
      case 'add': return 1;
      case 'multiply': return 2;
      case 'screen': return 3;
      case 'overlay': return 4;
      default: return 0;
    }
  };

  const renderFrame = useCallback(() => {
    const gl = glRef.current;
    const program = programRef.current;
    const video = videoRef.current;
    const texture = textureRef.current;

    if (!gl || !program || !video || !texture) return;

    if (video.readyState >= video.HAVE_CURRENT_DATA) {
        // Safe guard against zero dimensions
        if (video.videoWidth === 0 || video.videoHeight === 0) {
            requestRef.current = requestAnimationFrame(renderFrame);
            return;
        }

        // Update texture
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

        // Resize Canvas to Match Video Resolution 1:1 (Full Resolution)
        if (gl.canvas.width !== video.videoWidth || gl.canvas.height !== video.videoHeight) {
           gl.canvas.width = video.videoWidth;
           gl.canvas.height = video.videoHeight;
           gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
        }

        // Use Ref for layers to avoid closure staleness without re-creating function
        const activeLayers = layersRef.current.filter(l => l.visible);
        
        gl.uniform1i(gl.getUniformLocation(program, "u_activeLayers"), activeLayers.length);

        const typeArr = new Int32Array(8);
        const blendArr = new Int32Array(8);
        const opacityArr = new Float32Array(8);

        activeLayers.forEach((layer, index) => {
           if (index < 8) {
               typeArr[index] = mapTypeToInt(layer.type);
               blendArr[index] = mapBlendToInt(layer.blend);
               opacityArr[index] = layer.opacity;
           }
        });

        gl.uniform1iv(gl.getUniformLocation(program, "u_layerTypes"), typeArr);
        gl.uniform1iv(gl.getUniformLocation(program, "u_layerBlends"), blendArr);
        gl.uniform1fv(gl.getUniformLocation(program, "u_layerOpacities"), opacityArr);

        gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    requestRef.current = requestAnimationFrame(renderFrame);
  }, []); // Dependencies empty to ensure stable function reference

  // Manage Loop Lifecycle
  useEffect(() => {
    if (isPlaying) {
        requestRef.current = requestAnimationFrame(renderFrame);
    }
    return () => {
        if (requestRef.current) cancelAnimationFrame(requestRef.current);
    }
  }, [isPlaying, renderFrame]);

  // Handle Updates When Paused
  useEffect(() => {
    if (!isPlaying) {
       // Single frame render to reflect changes immediately while paused
       requestAnimationFrame(renderFrame);
    }
  }, [layers, isPlaying, renderFrame]);


  // --- File / Source Handlers ---

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (videoRef.current) {
      if (videoRef.current.src.startsWith('blob:')) {
         URL.revokeObjectURL(videoRef.current.src);
      }

      const url = URL.createObjectURL(file);
      videoRef.current.src = url;
      videoRef.current.load();
      
      setSourceType('video');
      setError(null);
      
      videoRef.current.play()
        .then(() => setIsPlaying(true))
        .catch(err => {
          console.error("Playback failed:", err);
          setIsPlaying(false);
        });
    }
    e.target.value = '';
  };

  const handleCameraStart = async () => {
    try {
      if (videoRef.current && videoRef.current.srcObject) {
         const stream = videoRef.current.srcObject as MediaStream;
         stream.getTracks().forEach(track => track.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } } // Request HD
      });
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.load();
        setSourceType('camera');
        setError(null);
        setIsPlaying(true);
        videoRef.current.play().catch(e => console.error(e));
      }
    } catch (err) {
      setError("Could not access camera. Please check permissions.");
    }
  };

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play().then(() => setIsPlaying(true)).catch(console.error);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  // --- Export Handlers ---

  const takeSnapshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    // Create high-res PNG (Lossless)
    const dataUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `chromascope-snapshot-${Date.now()}.png`;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const startRecording = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Capture stream at 60 FPS
    const stream = canvas.captureStream(60);
    const mimeTypes = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm'
    ];
    
    let selectedMimeType = mimeTypes.find(type => MediaRecorder.isTypeSupported(type)) || '';
    
    if (!selectedMimeType) {
        setError("Video recording not supported by this browser.");
        return;
    }

    try {
        // Set high bitrate (50 Mbps) to ensure "full resolution" visual quality
        const recorder = new MediaRecorder(stream, {
            mimeType: selectedMimeType,
            videoBitsPerSecond: 50000000 
        });

        recorder.ondataavailable = (e) => {
            if (e.data.size > 0) {
                recordedChunksRef.current.push(e.data);
            }
        };

        recorder.onstop = () => {
            const blob = new Blob(recordedChunksRef.current, { type: selectedMimeType });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `chromascope-recording-${Date.now()}.webm`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);
            recordedChunksRef.current = [];
        };

        recorder.start();
        mediaRecorderRef.current = recorder;
        setIsRecording(true);
    } catch (e) {
        console.error("Recording failed", e);
        setError("Failed to start recording.");
    }
  };

  const stopRecording = () => {
     if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
         mediaRecorderRef.current.stop();
         setIsRecording(false);
     }
  };

  // --- Layer Management ---

  const addLayer = () => {
    if (layers.length >= 8) return;
    setLayers([...layers, {
      id: Math.random().toString(36).substr(2, 9),
      type: 'original',
      blend: 'normal',
      opacity: 0.5,
      visible: true
    }]);
  };

  const updateLayer = (id: string, updates: Partial<Layer>) => {
    setLayers(layers.map(l => l.id === id ? { ...l, ...updates } : l));
  };

  const removeLayer = (id: string) => {
    setLayers(layers.filter(l => l.id !== id));
  };

  return (
    <div className="flex flex-col h-full max-w-7xl mx-auto w-full p-4 gap-4">
      
      {/* Main Viewport */}
      <div className="relative w-full aspect-video bg-gray-900 rounded-xl overflow-hidden border border-gray-800 shadow-2xl">
        {sourceType === 'none' && !error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-500 gap-4">
            <div className="p-4 bg-gray-800 rounded-full">
              <Settings2 className="w-8 h-8 opacity-50" />
            </div>
            <p className="font-medium">Select a video source to begin analysis</p>
          </div>
        )}
        
        {error && (
             <div className="absolute inset-0 flex flex-col items-center justify-center text-red-400 gap-4 bg-black/50 z-10">
                <p className="font-medium bg-red-900/20 px-4 py-2 rounded-lg border border-red-900/50">{error}</p>
             </div>
        )}
        
        {/* Hidden Video Element */}
        <video 
          ref={videoRef} 
          className="hidden" 
          playsInline 
          loop 
          muted 
          crossOrigin="anonymous"
          onEnded={() => setIsPlaying(false)}
          onError={(e) => {
             console.error("Video error:", e);
             setError("Error loading video source.");
             setSourceType('none');
          }}
        />
        
        {/* WebGL Canvas */}
        <canvas 
          ref={canvasRef} 
          className="w-full h-full object-contain"
        />

        {/* Recording Indicator */}
        {isRecording && (
            <div className="absolute top-4 right-4 flex items-center gap-2 bg-red-500/90 text-white px-3 py-1 rounded-full text-xs font-bold animate-pulse z-20 shadow-lg">
                <div className="w-2 h-2 bg-white rounded-full"></div>
                REC
            </div>
        )}

        {/* Overlay Controls */}
        {sourceType !== 'none' && (
            <div className="absolute bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/80 to-transparent opacity-0 hover:opacity-100 transition-opacity duration-300">
               <div className="flex items-center justify-center gap-4">
                 <button onClick={togglePlay} className="p-3 bg-white/10 hover:bg-white/20 backdrop-blur-md rounded-full text-white transition-all">
                   {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6" />}
                 </button>
               </div>
            </div>
        )}
      </div>

      {/* Controls Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 h-full">
        
        {/* Sidebar */}
        <div className="lg:col-span-1 flex flex-col gap-4">
            {/* Source Control */}
            <div className="bg-gray-900 rounded-xl border border-gray-800 p-4 flex flex-col gap-4">
               <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2">
                 <Settings2 className="w-4 h-4" /> Source
               </h3>
               
               <div className="grid grid-cols-2 gap-2">
                 <label className="flex flex-col items-center justify-center p-4 bg-gray-800 hover:bg-gray-700 rounded-lg cursor-pointer transition-colors border border-gray-700 hover:border-gray-500 relative group">
                   <Upload className="w-6 h-6 mb-2 text-indigo-400 group-hover:scale-110 transition-transform" />
                   <span className="text-sm font-medium">Upload</span>
                   <input 
                     type="file" 
                     accept="video/*" 
                     onChange={handleFileChange} 
                     className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" 
                   />
                 </label>
                 
                 <button onClick={handleCameraStart} className="flex flex-col items-center justify-center p-4 bg-gray-800 hover:bg-gray-700 rounded-lg cursor-pointer transition-colors border border-gray-700 hover:border-gray-500 group">
                   <Camera className="w-6 h-6 mb-2 text-emerald-400 group-hover:scale-110 transition-transform" />
                   <span className="text-sm font-medium">Camera</span>
                 </button>
               </div>
            </div>

            {/* Export Control */}
            <div className="bg-gray-900 rounded-xl border border-gray-800 p-4 flex flex-col gap-4 flex-1">
               <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2">
                 <Download className="w-4 h-4" /> Export (Full Res)
               </h3>
               
               <div className="grid grid-cols-1 gap-2">
                 <button 
                   onClick={takeSnapshot}
                   disabled={sourceType === 'none'}
                   className="flex items-center justify-between p-3 bg-gray-800 hover:bg-gray-700 rounded-lg transition-colors border border-gray-700 hover:border-gray-500 disabled:opacity-50 disabled:cursor-not-allowed group"
                 >
                   <div className="flex items-center gap-3">
                       <ImageIcon className="w-5 h-5 text-blue-400" />
                       <span className="text-sm font-medium">Save Snapshot</span>
                   </div>
                   <span className="text-xs text-gray-500 group-hover:text-gray-300">PNG</span>
                 </button>

                 <button 
                   onClick={isRecording ? stopRecording : startRecording}
                   disabled={sourceType === 'none'}
                   className={`flex items-center justify-between p-3 rounded-lg transition-colors border disabled:opacity-50 disabled:cursor-not-allowed group
                     ${isRecording 
                        ? 'bg-red-900/30 border-red-500/50 hover:bg-red-900/50' 
                        : 'bg-gray-800 border-gray-700 hover:bg-gray-700 hover:border-gray-500'
                     }`}
                 >
                   <div className="flex items-center gap-3">
                       {isRecording ? (
                           <Circle className="w-5 h-5 text-red-500 fill-red-500 animate-pulse" />
                       ) : (
                           <Video className="w-5 h-5 text-rose-400" />
                       )}
                       <span className="text-sm font-medium">
                           {isRecording ? 'Stop Recording' : 'Start Recording'}
                       </span>
                   </div>
                   <span className="text-xs text-gray-500 group-hover:text-gray-300">WEBM</span>
                 </button>
               </div>
            </div>
        </div>

        {/* Layers Control */}
        <div className="lg:col-span-2 bg-gray-900 rounded-xl border border-gray-800 p-4 flex flex-col">
           <div className="flex items-center justify-between mb-4">
             <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2">
               <Layers className="w-4 h-4" /> Composition Layers
             </h3>
             <button 
               onClick={addLayer}
               disabled={layers.length >= 8}
               className="flex items-center gap-2 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-gray-800 disabled:text-gray-500 text-white text-sm rounded-lg transition-colors"
             >
               <Plus className="w-4 h-4" /> Add Layer
             </button>
           </div>

           <div className="space-y-2 overflow-y-auto max-h-[400px] pr-2 custom-scrollbar">
             {layers.map((layer, index) => (
               <div key={layer.id} className="bg-gray-800/50 border border-gray-700/50 rounded-lg p-3 flex flex-col sm:flex-row items-center gap-3 group">
                 
                 {/* Index */}
                 <div className="text-gray-500 text-xs font-mono w-6 text-center select-none">
                    {index + 1}
                 </div>

                 {/* Channel Select */}
                 <div className="flex-1 w-full sm:w-auto">
                    <select 
                      value={layer.type}
                      onChange={(e) => updateLayer(layer.id, { type: e.target.value as ChannelType })}
                      className="w-full bg-gray-900 border border-gray-700 text-gray-200 text-sm rounded-md px-2 py-1.5 focus:outline-none focus:border-indigo-500"
                    >
                      {CHANNEL_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                 </div>

                 {/* Blend Mode */}
                 <div className="w-full sm:w-32">
                    <select 
                      value={layer.blend}
                      onChange={(e) => updateLayer(layer.id, { blend: e.target.value as BlendMode })}
                      className="w-full bg-gray-900 border border-gray-700 text-gray-200 text-sm rounded-md px-2 py-1.5 focus:outline-none focus:border-indigo-500"
                    >
                      {BLEND_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                 </div>

                 {/* Opacity Slider */}
                 <div className="flex items-center gap-2 w-full sm:w-32">
                   <div className="h-1.5 flex-1 bg-gray-700 rounded-full overflow-hidden relative group/slider">
                     <div className="h-full bg-indigo-500" style={{ width: `${layer.opacity * 100}%` }} />
                     <input 
                        type="range" 
                        min="0" max="1" step="0.01"
                        value={layer.opacity}
                        onChange={(e) => updateLayer(layer.id, { opacity: parseFloat(e.target.value) })}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" 
                     />
                   </div>
                   <span className="text-xs text-gray-400 w-8 text-right">{Math.round(layer.opacity * 100)}%</span>
                 </div>
                 
                 {/* Actions */}
                 <div className="flex items-center gap-1 border-l border-gray-700 pl-2">
                   <button 
                     onClick={() => updateLayer(layer.id, { visible: !layer.visible })}
                     className={`p-1.5 rounded-md transition-colors ${layer.visible ? 'text-indigo-400 hover:bg-indigo-400/10' : 'text-gray-600 hover:text-gray-400'}`}
                   >
                     {layer.visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                   </button>
                   <button 
                     onClick={() => removeLayer(layer.id)}
                     className="p-1.5 text-gray-500 hover:text-red-400 hover:bg-red-400/10 rounded-md transition-colors"
                   >
                     <Trash2 className="w-4 h-4" />
                   </button>
                 </div>
               </div>
             ))}
           </div>
        </div>

      </div>
    </div>
  );
};

export default VideoAnalyzer;