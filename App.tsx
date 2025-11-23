import React, { useState } from 'react';
import VideoAnalyzer from './components/VideoAnalyzer';
import { MonitorPlay, Info, X } from 'lucide-react';

const App: React.FC = () => {
  const [showInfo, setShowInfo] = useState(false);

  return (
    <div className="min-h-screen bg-gray-950 flex flex-col font-sans text-gray-100 selection:bg-indigo-500/30">
      {/* Header */}
      <header className="border-b border-gray-800 bg-gray-900/50 backdrop-blur-md sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-600 rounded-lg shadow-lg shadow-indigo-900/20">
              <MonitorPlay className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-white">
              Chroma<span className="text-indigo-400">Scope</span>
            </h1>
          </div>
          <button
            onClick={() => setShowInfo(true)}
            className="p-2 text-gray-400 hover:text-white hover:bg-gray-800 rounded-lg transition-colors"
            aria-label="About"
          >
            <Info className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex flex-col relative overflow-hidden">
        <VideoAnalyzer />
      </main>

      {/* Info Modal */}
      {showInfo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl shadow-2xl max-w-md w-full p-6 relative">
            <button 
              onClick={() => setShowInfo(false)}
              className="absolute top-4 right-4 text-gray-500 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
              <MonitorPlay className="w-5 h-5 text-indigo-400" />
              About ChromaScope
            </h2>
            <p className="text-gray-300 mb-4 leading-relaxed">
              A professional-grade real-time video analyzer that decomposes video feeds into their constituent color channels.
            </p>
            <ul className="space-y-2 text-sm text-gray-400 mb-6">
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 bg-indigo-500 rounded-full"></span>
                HSV Extraction (Hue, Saturation, Value)
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 bg-cyan-500 rounded-full"></span>
                CMYK Separation (Cyan, Magenta, Yellow, Key)
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 bg-purple-500 rounded-full"></span>
                Multi-layer blending & compositing
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full"></span>
                GPU-accelerated processing
              </li>
            </ul>
            <div className="text-xs text-gray-600 border-t border-gray-800 pt-4">
              v1.0.0 • Powered by WebGL
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;