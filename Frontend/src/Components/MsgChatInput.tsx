import React, { useRef, useEffect, useState } from 'react'
import { Square, Paperclip, X, AlertTriangle, Cpu, Image, FileText, Camera, Code, Mic, Loader2, GraduationCap, ArrowUp } from 'lucide-react'
import { ModelSelector } from './ModelSelector'
import { transcribeAudio, getSpeechStatus } from '../API/Speech'

interface SpeechResult {
  transcript: string
}

interface SpeechResultList {
  isFinal: boolean
  length: number
  [index: number]: SpeechResult
}

interface SpeechResultEvent {
  resultIndex: number
  results: {
    length: number
    [index: number]: SpeechResultList
  }
}

interface SpeechRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechResultEvent) => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}

interface SpeechRecognitionCtor {
  new (): SpeechRecognitionLike
}

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionCtor
  webkitSpeechRecognition?: SpeechRecognitionCtor
}

const toErrorInfo = (err: unknown): { name: string; message: string } => {
  if (typeof err === 'object' && err !== null) {
    const e = err as { name?: unknown; message?: unknown }
    return {
      name: typeof e.name === 'string' ? e.name : '',
      message: typeof e.message === 'string' ? e.message : '',
    }
  }
  return { name: '', message: typeof err === 'string' ? err : '' }
}

interface MsgChatInputProps {
  input: string
  setInput: (value: string | ((prev: string) => string)) => void
  loading: boolean
  uploading: boolean
  errorMessage: string | null
  clearError: (() => void) | undefined
  selectedModel: string
  setSelectedModel: (model: 'small' | 'large' | 'thinking' | 'critiq') => void
  researchPaperMode?: boolean
  onToggleResearchPaperMode?: () => void
  pendingFile: File | null
  previewUrl: string | null
  pendingCode: { name: string; content: string } | null
  activeTool: string | null // NOTE: Currently unused, can be removed or implemented
  clearStaging: () => void
  handleSendAction: () => void
  stopGeneration: () => void
  handleKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  handlePaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  handleTextPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  handleDragOver: (e: React.DragEvent<HTMLDivElement>) => void
  handleDragLeave: (e: React.DragEvent<HTMLDivElement>) => void
  handleDrop: (e: React.DragEvent<HTMLDivElement>) => void
  onFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void
  formatFileSize: (size: number) => string
  getFileIcon: (ext: string) => React.ReactNode
  setIsCodeModalOpen: (open: boolean) => void
  startCamera: () => void
  tokenCount: number
  setErrorMessage?: (message: string) => void
}

export const MsgChatInput = ({
  input,
  setInput,
  loading,
  uploading,
  errorMessage,
  clearError,
  selectedModel,
  setSelectedModel,
  researchPaperMode = false,
  onToggleResearchPaperMode,
  pendingFile,
  previewUrl,
  pendingCode,
  clearStaging,
  handleSendAction,
  stopGeneration,
  handleKeyDown,
  handlePaste,
  handleTextPaste,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  onFileSelect,
  formatFileSize,
  getFileIcon,
  setIsCodeModalOpen,
  startCamera,
  tokenCount,
  setErrorMessage
}: MsgChatInputProps) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [fileAcceptType, setFileAcceptType] = useState<string>('.*')
  const [isRecording, setIsRecording] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  // Live interim transcript shown while speaking
  const [interimText, setInterimText] = useState<string>('')
  // Animated audio level bars (0–1 per bar)
  const [audioLevels, setAudioLevels] = useState<number[]>([0.2, 0.4, 0.3, 0.5, 0.2])

  const menuRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const inputContainerRef = useRef<HTMLDivElement>(null)
  const [editingFileInputs, setEditingFileInputs] = useState<File[]>([])
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const audioStreamRef = useRef<MediaStream | null>(null)
  const speechRecognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const focusAfterSpeechRef = useRef(false)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const animFrameRef = useRef<number | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const removeEditFile = (index: number) => {
    setEditingFileInputs(prev => prev.filter((_, i) => i !== index))
  }

  const speechBusy = isRecording || transcribing
  const voiceDetected = isRecording && (interimText.trim().length > 0 || audioLevels.some(level => level > 0.18))

  useEffect(() => {
    if (!speechBusy && focusAfterSpeechRef.current) {
      focusAfterSpeechRef.current = false
      // Wait for textarea to mount after conditional render.
      requestAnimationFrame(() => {
        textareaRef.current?.focus()
      })
    }
  }, [speechBusy])

  // Auto-resize message text box console
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`
  }, [input])

  // Track snippet changes to auto-refocus chat box upon successful modal close context handoffs
  useEffect(() => {
    if (pendingCode) {
      textareaRef.current?.focus()
    }
  }, [pendingCode])

  // Handle outside dropdown context drop close
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])


  const triggerNativeUpload = (acceptType: string) => {
    setFileAcceptType(acceptType)
    setIsMenuOpen(false)
    setTimeout(() => {
      fileInputRef.current?.click()
    }, 50)
  }

  // Clean up any active recording session when the component unmounts
  useEffect(() => {
    return () => {
      mediaRecorderRef.current?.stop()
      audioStreamRef.current?.getTracks().forEach((track: MediaStreamTrack) => track.stop())
      speechRecognitionRef.current?.stop()
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current)
      audioCtxRef.current?.close()
    }
  }, [])

  // Animate audio level bars from the AnalyserNode
  const startLevelAnimation = (analyser: AnalyserNode) => {
    const data = new Uint8Array(analyser.frequencyBinCount)
    const BAR_COUNT = 5
    const tick = () => {
      analyser.getByteFrequencyData(data)
      const step = Math.floor(data.length / BAR_COUNT)
      const levels = Array.from({ length: BAR_COUNT }, (_, i) => {
        const slice = data.slice(i * step, (i + 1) * step)
        const avg = slice.reduce((s, v) => s + v, 0) / slice.length
        return Math.min(1, avg / 180)
      })
      setAudioLevels(levels)
      animFrameRef.current = requestAnimationFrame(tick)
    }
    tick()
  }

  const stopLevelAnimation = () => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current)
      animFrameRef.current = null
    }
    setAudioLevels([0.2, 0.4, 0.3, 0.5, 0.2])
  }

  const stopMicTracks = () => {
    audioStreamRef.current?.getTracks().forEach((track: MediaStreamTrack) => track.stop())
    audioStreamRef.current = null
    stopLevelAnimation()
    audioCtxRef.current?.close().catch(() => {})
    audioCtxRef.current = null
    analyserRef.current = null
  }

  const handleMicClick = async () => {
    if (isRecording) {
      // Stop recording; onstop will send the full audio in ONE request.
      speechRecognitionRef.current?.stop()
      speechRecognitionRef.current = null
      const recorder = mediaRecorderRef.current
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop()
      } else {
        stopMicTracks()
        setIsRecording(false)
        setInterimText('')
        focusAfterSpeechRef.current = true
      }
      return
    }

    if (transcribing) return

    // Proactive check: surface the "not configured" error before touching the mic
    try {
      const configured = await getSpeechStatus()
      if (!configured) {
        const msg = 'Speech-to-text is not configured yet. Ask an administrator to add a Speech (ASR) provider under Admin → AI APIs.'
        if (setErrorMessage) setErrorMessage(msg)
        else alert(msg)
        return
      }
    } catch (err) {
      console.error('Speech config check failed', err)
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      audioStreamRef.current = stream
      audioChunksRef.current = []
      setInterimText('')

      // ── Audio level analyser for waveform bars (cosmetic) ────────────────────
      try {
        const ctx = new AudioContext()
        audioCtxRef.current = ctx
        const source = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        source.connect(analyser)
        analyserRef.current = analyser
        startLevelAnimation(analyser)
      } catch {
        // non-fatal
      }

      // ── Web Speech API for live interim transcript display only ──────────────
      const speechWindow = window as SpeechWindow
      const SpeechRecognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition
      if (SpeechRecognition) {
        const sr = new SpeechRecognition()
        sr.continuous = true
        sr.interimResults = true
        sr.lang = navigator.language || 'en-US'
        sr.onresult = (event) => {
          let interim = ''
          let finals = ''
          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i]
            const text = result?.[0]?.transcript || ''
            if (result.isFinal) finals += text
            else if (i >= event.resultIndex) interim += text
          }
          setInterimText((finals + interim).trim())
        }
        sr.onerror = () => { /* silent — server STT is the source of truth */ }
        sr.start()
        speechRecognitionRef.current = sr
      }

      // ── Record until Stop, then send ONE full audio blob to STT ──────────────
      const recorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : undefined })
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data)
      }
      recorder.onstop = async () => {
        stopMicTracks()
        setIsRecording(false)
        setInterimText('')

        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        audioChunksRef.current = []
        if (blob.size === 0) {
          focusAfterSpeechRef.current = true
          return
        }
        await sendToStt(blob)
      }
      mediaRecorderRef.current = recorder
      recorder.start()
      setIsRecording(true)
    } catch (err) {
      console.error('Microphone access denied or unavailable', err)
      let reason = 'Could not access the microphone. Please check your browser permissions.'
      const error = toErrorInfo(err)
      const name = error.name || error.message
      if (!navigator.mediaDevices?.getUserMedia) {
        reason = 'Microphone is only available on HTTPS (or localhost). Open this app over a secure connection to use voice input.'
      } else if (name === 'NotAllowedError' || name.includes('Permission')) {
        reason = 'Microphone permission was blocked. Click the lock icon in the address bar and re-enable microphone access.'
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name.includes('no microphone')) {
        reason = 'No microphone was detected on this device.'
      } else if (name === 'NotReadableError' || name === 'TrackStartError' || name.includes('in use')) {
        reason = 'The microphone is already in use by another application. Close it and try again.'
      }
      if (setErrorMessage) setErrorMessage(reason)
      else alert(reason)
    }
  }

  const sendToStt = async (blob: Blob) => {
    setTranscribing(true)
    try {
      const rawText = (await transcribeAudio(blob)).trim()
      if (!rawText) return
      setInput((prev) => (prev.trim() ? `${prev.trim()} ${rawText}` : rawText))
    } catch (err) {
      console.error('Speech-to-text failed', err)
      if (setErrorMessage) {
        setErrorMessage(toErrorInfo(err).message || 'Speech transcription failed. Please try again.')
      } else {
        alert('Speech transcription failed. Please try again.')
      }
    } finally {
      setTranscribing(false)
      focusAfterSpeechRef.current = true
    }
  }

  return (
    <div className="px-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-4 pt-2 shrink-0">
      <div className="relative max-w-3xl mx-auto w-full">


        {/* File Attachment Upload Preview Box */}
        {previewUrl && (
          <div className="flex items-center gap-3 mb-2.5 p-2 bg-gray-50 dark:bg-gray-800/60 rounded-xl border border-gray-200 dark:border-gray-700/60 w-fit relative group animate-in fade-in slide-in-from-bottom-2 duration-150">
            <div className="relative h-14 w-14 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 shrink-0 shadow-sm">
              {pendingFile?.type.startsWith('image/') ? (
                <img src={previewUrl} alt="Preview" className="h-full w-full object-cover" />
              ) : (
                <div className="h-full w-full flex items-center justify-center bg-white dark:bg-gray-900">
                  {getFileIcon('.' + (pendingFile?.name.split('.').pop() || ''))}
                </div>
              )}
            </div>
            <div className="flex flex-col pr-6 max-w-44 sm:max-w-xs">
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 truncate">{pendingFile?.name || 'Pasted File'}</p>
              <p className="text-[10px] text-gray-400 mt-0.5 font-medium">{formatFileSize(pendingFile?.size || 0)}</p>
            </div>
            <button onClick={clearStaging} className="absolute -top-1.5 -right-1.5 p-1 bg-gray-200 dark:bg-gray-700 hover:bg-red-500 hover:text-white dark:hover:bg-red-600 rounded-full text-gray-500 dark:text-gray-400 transition-colors shadow-sm cursor-pointer" title="Remove attachment">
              <X size={10} />
            </button>
          </div>
        )}

        {/* Claude-Style Code Block Preview Card */}
        {pendingCode && (
          <div 
            onClick={() => setIsCodeModalOpen(true)}
            className="flex flex-col mb-2.5 bg-gray-50 dark:bg-gray-950 text-gray-800 dark:text-gray-200 rounded-xl border border-gray-200 dark:border-gray-800/80 w-64 overflow-hidden relative group cursor-pointer hover:border-indigo-500/80 dark:hover:border-indigo-500/80 transition-all shadow-md select-none animate-in fade-in slide-in-from-bottom-2 duration-150"
            title="Click to edit code snippet context"
          >
            <div className="flex items-center justify-between px-3 py-2 bg-gray-100 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Code size={13} className="text-indigo-500 dark:text-indigo-400 shrink-0" />
                <span className="text-[11px] font-mono font-medium text-gray-600 dark:text-gray-300 truncate">{pendingCode.name}</span>
              </div>
              <button 
                onClick={(e) => { e.stopPropagation(); clearStaging(); }} 
                className="p-0.5 rounded-md hover:bg-gray-200 dark:hover:bg-gray-800 text-gray-400 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition-colors"
                title="Remove snippet"
              >
                <X size={13} />
              </button>
            </div>
            
            <div className="p-2.5 font-mono text-[10px] leading-relaxed text-gray-500 dark:text-gray-400 max-h-20 overflow-hidden relative mask-linear-gradient">
              <pre className="whitespace-pre-wrap truncate-lines">
                {pendingCode.content.split('\n').slice(0, 4).join('\n') || 'Empty block'}
              </pre>
              <div className="absolute bottom-0 left-0 right-0 h-4 bg-linear-to-t from-gray-50 dark:from-gray-950 to-transparent pointer-events-none" />
            </div>
          </div>
        )}

        {/* Structured Network Error Alert Header */}
        {errorMessage && (
          <div className="flex items-center justify-between gap-3 mb-2.5 p-3 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 text-red-700 dark:text-red-400 text-xs rounded-xl shadow-sm animate-in fade-in slide-in-from-bottom-2 duration-150">
            <div className="flex items-center gap-2">
              <AlertTriangle size={14} className="text-red-500 shrink-0" />
              <p className="font-medium leading-relaxed">{errorMessage}</p>
            </div>
            {clearError && (
              <button onClick={clearError} className="p-1 text-red-400 hover:text-red-600 dark:hover:text-red-300 rounded-lg hover:bg-red-100 dark:hover:bg-red-950/40 transition-colors cursor-pointer" title="Dismiss message">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        {/* Inline Editing File Attachments */}
        {editingFileInputs.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2.5">
            {editingFileInputs.map((file, index) => (
              <div
                key={index}
                className="flex items-center gap-2 px-2 py-1 bg-gray-50 dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700"
              >
                <Paperclip size={12} className="text-gray-500" />
                <span className="text-xs text-gray-700 dark:text-gray-300 max-w-32 truncate">{file.name}</span>
                <button
                  onClick={() => removeEditFile(index)}
                  className="p-0.5 hover:bg-red-100 dark:hover:bg-red-900/30 rounded text-gray-400 hover:text-red-500"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Core Chat Console Layout */}
        <div
          ref={inputContainerRef}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`flex flex-col gap-2 rounded-2xl border px-3.5 pt-3 pb-2.5 shadow-sm transition-all ${!speechBusy ? 'focus-within:ring-2 focus-within:ring-indigo-500/20 focus-within:border-indigo-400/60 dark:focus-within:border-indigo-500/50' : ''} ${errorMessage ? 'border-red-300 dark:border-red-900/60' : ''}`}
          style={{
            backgroundColor: speechBusy ? (isRecording ? (voiceDetected ? 'rgba(99,102,241,0.06)' : 'rgba(239,68,68,0.04)') : 'rgba(59,130,246,0.04)') : 'var(--bg-card)',
            borderColor: errorMessage
              ? undefined
              : speechBusy ? (isRecording ? (voiceDetected ? 'rgba(99,102,241,0.35)' : 'rgba(239,68,68,0.30)') : 'rgba(59,130,246,0.30)') : 'var(--border-medium)'
          }}
        >
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={(e) => { onFileSelect(e); if (fileInputRef.current) fileInputRef.current.value = ''; }} 
            className="hidden" 
            accept={fileAcceptType} 
          />

          {speechBusy ? (
            <div className="flex items-center gap-3 w-full min-h-[44px] animate-in fade-in duration-150">
              <div className="relative shrink-0 ml-1">
                <div className={`h-2.5 w-2.5 rounded-full ${isRecording ? (voiceDetected ? 'bg-indigo-500' : 'bg-red-500') : 'bg-blue-500'}`} />
                {isRecording && <div className={`absolute inset-0 rounded-full animate-ping opacity-60 ${voiceDetected ? 'bg-indigo-500' : 'bg-red-500'}`} />}
              </div>

              {isRecording ? (
                <div className="flex items-end gap-[3px] h-7 shrink-0">
                  {audioLevels.map((level, i) => (
                    <div key={i} className={`w-1 rounded-full transition-all duration-75 ${voiceDetected ? 'bg-indigo-500' : 'bg-red-400'}`} style={{ height: `${Math.max(18, level * 100)}%` }} />
                  ))}
                </div>
              ) : (
                <div className="flex items-end gap-[3px] h-7 shrink-0">
                  {[0.6, 0.9, 0.7, 1, 0.5].map((h, i) => (
                    <div key={i} className="w-1 rounded-full bg-blue-500" style={{ height: `${h * 100}%`, animation: `pulse 0.8s ease-in-out ${i * 0.12}s infinite alternate` }} />
                  ))}
                </div>
              )}

              <div className="flex-1 min-w-0 py-1">
                <p className={`text-sm font-semibold ${isRecording ? (voiceDetected ? 'text-indigo-600 dark:text-indigo-400' : 'text-red-600 dark:text-red-400') : 'text-blue-600 dark:text-blue-400'}`}>
                  {transcribing ? 'Transcribing your voice…' : voiceDetected ? 'Listening…' : 'Speak now — tap Stop when done'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {isRecording
                    ? (interimText ? `"${interimText}"` : 'Voice input is active. Your message will appear here after processing.')
                    : 'Your message will appear in the input box for review before sending.'}
                </p>
              </div>

              {isRecording ? (
                <button
                  onClick={handleMicClick}
                  className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl text-white text-xs font-semibold transition-all shadow-sm hover:shadow-md ${voiceDetected ? 'bg-indigo-600 hover:bg-indigo-500' : 'bg-red-600 hover:bg-red-500'}`}
                  title="Stop recording"
                >
                  <div className="h-2 w-2 rounded-sm bg-white" />
                  Stop
                </button>
              ) : (
                <div className="shrink-0 p-2 rounded-xl bg-blue-500 text-white shadow-sm">
                  <Loader2 size={16} className="animate-spin" />
                </div>
              )}
            </div>
          ) : (
            <>
              <textarea
                ref={textareaRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={(e) => { handleTextPaste(e); handlePaste(e); }}
                disabled={!!errorMessage || speechBusy}
                placeholder={errorMessage ? "Resolve engine block exception to continue..." : "Ask anything…"}
                rows={1}
                className="w-full bg-transparent resize-none outline-none text-[14.5px] text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 max-h-44 leading-relaxed disabled:opacity-50 px-0.5"
              />

              {/* Bottom Composer Toolbar */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5">
                  {/* Attachment Actions Selector Menu */}
                  <div className="relative" ref={menuRef}>
                    <button 
                      onClick={() => !uploading && !errorMessage && !speechBusy && setIsMenuOpen(!isMenuOpen)} 
                      disabled={uploading || !!errorMessage || speechBusy} 
                      className={`p-1.5 rounded-xl transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
                        isMenuOpen ? 'bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-white' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                      }`} 
                      title="Attach files or context"
                    >
                      <Paperclip size={17} />
                    </button>

                    {/* Float Dropdown Action List */}
                    {isMenuOpen && (
                      <div className="absolute bottom-full left-0 mb-2 w-56 bg-white dark:bg-[#181b24] border border-slate-200 dark:border-white/10 rounded-xl shadow-xl py-1.5 z-50 animate-in fade-in slide-in-from-bottom-3 duration-200">
                        <button onClick={() => triggerNativeUpload('image/*')} className="w-full px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors cursor-pointer">
                          <Image size={15} className="text-blue-500" />
                          <span>Upload image</span>
                        </button>
                        <button onClick={() => triggerNativeUpload('.pdf,.doc,.docx,.txt,.csv,.json')} className="w-full px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors cursor-pointer">
                          <FileText size={15} className="text-purple-500" />
                          <span>Upload document</span>
                        </button>
                        <button onClick={startCamera} className="w-full px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors cursor-pointer">
                          <Camera size={15} className="text-emerald-500" />
                          <span>Photo (Camera snap)</span>
                        </button>
                        <div className="h-px bg-slate-100 dark:bg-white/10 my-1" />
                        <button onClick={() => { setIsMenuOpen(false); setIsCodeModalOpen(true); }} className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.06] flex items-center gap-2.5 transition-colors cursor-pointer">
                          <Cpu size={15} className="text-indigo-500" />
                          <span>Inject Code RAG Context</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedModel !== 'small' && onToggleResearchPaperMode && (
                    <button
                      type="button"
                      onClick={onToggleResearchPaperMode}
                      disabled={loading || uploading || speechBusy}
                      aria-pressed={researchPaperMode}
                      title={
                        researchPaperMode
                          ? 'Research Paper Mode ON: SearXNG searches only academic research papers'
                          : 'Research Paper Mode OFF: click to restrict SearXNG to research papers only'
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border text-xs sm:text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        researchPaperMode
                          ? 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-400 dark:border-indigo-500/60 text-indigo-700 dark:text-indigo-300'
                          : 'bg-slate-50 dark:bg-white/[0.04] border-slate-200/80 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      <GraduationCap size={13} />
                      <span className="hidden sm:inline">Papers</span>
                    </button>
                  )}
                </div>

                {/* Right Controls: Tokens, Model Selector, Mic, Send */}
                <div className="flex items-center gap-2 shrink-0">
                  {tokenCount > 0 && (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums whitespace-nowrap">
                      {tokenCount} tokens
                    </span>
                  )}

                  <ModelSelector
                    value={selectedModel || 'small'}
                    onChange={setSelectedModel}
                    disabled={loading || uploading || speechBusy}
                    size="compact"
                  />

                  {/* Voice → text (ASR) mic button */}
                  <button
                    onClick={handleMicClick}
                    disabled={transcribing || !!errorMessage || loading || uploading}
                    className={`relative p-1.5 rounded-xl transition-all duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
                      isRecording
                        ? 'bg-red-500 hover:bg-red-600 text-white shadow-md shadow-red-500/30 scale-110'
                        : transcribing
                        ? 'bg-blue-500 text-white shadow-md shadow-blue-500/30'
                        : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]'
                    }`}
                    title={isRecording ? 'Stop recording & transcribe' : transcribing ? 'Processing voice…' : 'Record voice message'}
                  >
                    {transcribing
                      ? <Loader2 size={16} className="animate-spin" />
                      : <Mic size={16} />
                    }
                    {isRecording && (
                      <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-red-300 animate-ping" />
                    )}
                  </button>

                  {loading || uploading ? (
                    <button
                      onClick={stopGeneration}
                      className="w-8 h-8 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center transition-colors cursor-pointer shadow-xs"
                      title={uploading ? 'Cancel upload' : 'Stop generation'}
                    >
                      <Square size={13} fill="white" />
                    </button>
                  ) : (
                    <button 
                      onClick={() => handleSendAction()} 
                      disabled={speechBusy || (!input.trim() && !pendingFile && !pendingCode) || !!errorMessage}
                      className="w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 disabled:bg-slate-200 dark:disabled:bg-white/10 disabled:text-slate-400 dark:disabled:text-slate-500 disabled:cursor-not-allowed text-white flex items-center justify-center transition-all cursor-pointer shadow-xs"
                      title="Send message"
                    >
                      <ArrowUp size={16} strokeWidth={2.4} />
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}