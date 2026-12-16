/* eslint-disable react-refresh/only-export-components -- dev-only preview page */
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import '../src/index.css'
import { MessageBubble } from '../src/Components/MessageBubble'
import { ThinkingIndicator } from '../src/Components/ThinkingIndicator'
import type { Message } from '../src/Context/ChatContext'
import type { ToolCall } from '../src/Components/MessageBubble'

const noop = () => {}
const NOW = '12:00'
const bubbleProps = {
  getFileIcon: () => null,
  formatFileSize: () => '0 KB',
  formatTime: () => NOW,
  onOpenTextPreview: noop,
}

const GroupLabel = ({ children }: { children: ReactNode }) => (
  <div className="text-[10px] font-semibold uppercase tracking-widest px-1" style={{ color: 'var(--text-secondary)' }}>
    {children}
  </div>
)

const webSearchTool: ToolCall = {
  id: 't1',
  name: 'web_search',
  status: 'completed',
  result: 'URL: https://example.com/article\nURL: https://docs.python.org/3/',
}
const pythonTool: ToolCall = {
  id: 't2',
  name: 'run_python',
  status: 'running',
  code: 'import math\nprint(math.sqrt(144))',
}
const pythonDoneTool: ToolCall = { ...pythonTool, status: 'completed' }
const failedTool: ToolCall = {
  id: 't4',
  name: 'vector_db_search',
  status: 'failed',
  error: 'No matching documents',
}

const liveMsg: Message & { isUser?: boolean } = {
  _id: 'live',
  role: 'assistant',
  content: '',
  reasoning:
    'I should search the web for the current reference value, then compute the square root in Python.\n\nThe search results confirm the formula. Now I will run the calculation.',
  toolCalls: [webSearchTool, pythonTool],
  thinkingSteps: [
    {
      kind: 'reasoning',
      text: 'I should search the web for the current reference value, then compute the square root in Python.',
    },
    { kind: 'tool', toolCallId: 't1' },
    { kind: 'reasoning', text: 'The search results confirm the formula. Now I will run the calculation.' },
    { kind: 'tool', toolCallId: 't2' },
  ],
  createdAt: '2026-12-16T12:00:00Z',
}

const finishedMsg: Message & { isUser?: boolean } = {
  _id: 'finished',
  role: 'assistant',
  content: 'The answer is 12.',
  reasoning:
    'I checked the web for the current reference value and ran Python to compute the square root of 144.\n\nBoth agree: 12.',
  toolCalls: [webSearchTool, pythonDoneTool, failedTool],
  thinkingSteps: [
    {
      kind: 'reasoning',
      text: 'I checked the web for the current reference value and ran Python to compute the square root of 144.',
    },
    { kind: 'tool', toolCallId: 't1' },
    { kind: 'reasoning', text: 'Both agree: 12.' },
    { kind: 'tool', toolCallId: 't2' },
    { kind: 'tool', toolCallId: 't4' },
  ],
  createdAt: '2026-12-16T12:00:00Z',
}

const historyMsg: Message & { isUser?: boolean } = {
  _id: 'history',
  role: 'assistant',
  content: 'Loaded from history: reasoning then tools.',
  reasoning: 'This message came from the server without live step order.',
  toolCalls: [pythonDoneTool],
  createdAt: '2026-12-16T12:00:00Z',
}

const States = () => (
  <div className="space-y-6">
    <div className="space-y-2">
      <GroupLabel>Transient: before first step</GroupLabel>
      <div className="flex items-center gap-2.5 pl-0.5">
        <div className="w-7 h-7 rounded-full bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white text-xs shrink-0 shadow-sm ring-1 ring-black/5 dark:ring-white/10">
          ✦
        </div>
        <ThinkingIndicator />
      </div>
    </div>

    <div className="space-y-2">
      <GroupLabel>Live: thinking → tool → thinking → tool</GroupLabel>
      <MessageBubble {...bubbleProps} msg={liveMsg} isThinking />
    </div>

    <div className="space-y-2">
      <GroupLabel>Finished: collapsed block (click to open)</GroupLabel>
      <MessageBubble {...bubbleProps} msg={finishedMsg} />
    </div>

    <div className="space-y-2">
      <GroupLabel>History fallback: reasoning then tools</GroupLabel>
      <MessageBubble {...bubbleProps} msg={historyMsg} />
    </div>
  </div>
)

const Column = ({ title, dark }: { title: string; dark?: boolean }) => (
  <div className={dark ? 'dark col' : 'col'}>
    <div
      className="rounded-3xl p-5 border border-black/5"
      style={{ backgroundColor: 'var(--bg-chat)', color: 'var(--text-primary)' }}
    >
      <div className="text-[11px] font-semibold uppercase tracking-widest mb-4" style={{ color: 'var(--text-secondary)' }}>
        {title}
      </div>
      <States />
    </div>
  </div>
)

const ScrollCase = () => (
  <div className="rounded-3xl p-5 border border-black/5 mt-6" style={{ backgroundColor: '#fafaf9', width: 820 }}>
    <div className="text-[11px] font-semibold uppercase tracking-widest mb-3" style={{ color: '#57534e' }}>
      Scroll anchoring check: expanding Python must grow downward (row stays put)
    </div>
    <div
      id="preview-scroll"
      className="rounded-2xl p-3 space-y-3 overflow-y-auto"
      style={{ height: 320, backgroundColor: 'var(--bg-chat)', overflowAnchor: 'none' }}
    >
      <MessageBubble {...bubbleProps} msg={finishedMsg} />
      {Array.from({ length: 8 }, (_, i) => (
        <div
          key={i}
          className="px-4 py-2.5 text-sm rounded-2xl shadow-sm"
          style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)', maxWidth: '80%' }}
        >
          Filler message {i + 1}: anchor content below the thinking block that stays in view while scrolling.
        </div>
      ))}
    </div>
  </div>
)

createRoot(document.getElementById('root')!).render(
  <div className="min-h-screen p-6" style={{ backgroundColor: '#e7e5e4' }}>
    <div className="grid grid-cols-2 gap-6 items-start" style={{ width: 1360 }}>
      <Column title="Light" />
      <Column title="Dark" dark />
    </div>
    <ScrollCase />
  </div>,
)
