import React, { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Copy, Check } from 'lucide-react'

interface MarkdownRendererProps {
  content: string
  isUser: boolean
}

// Opaque & blurred floating copy action button
const CopyButton = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      console.error('Failed to copy text: ', err)
    }
  }

  return (
    <button
      onClick={handleCopy}
      className="flex items-center gap-1.5 text-[10px] text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200 transition-all bg-white/90 dark:bg-gray-800/90 hover:bg-white dark:hover:bg-gray-700 px-2.5 py-1 rounded-md font-sans font-medium border border-gray-200 dark:border-gray-700 shadow-xs backdrop-blur-xs cursor-pointer select-none"
      title="Copy code to clipboard"
    >
      {copied ? <Check size={11} className="text-green-500" /> : <Copy size={11} />}
      {copied ? 'Copied!' : 'Copy'}
    </button>
  )
}

// 1. Bash/Shell System Block Terminal Component
const BashTerminal = ({ code }: { code: string }) => (
  <div className="my-2 rounded-lg border font-mono bg-gray-50 border-gray-200 text-black dark:bg-[#0d1117] dark:border-gray-700 dark:text-gray-300 shadow-md w-full">
    <div className="flex items-center bg-gray-100 border-gray-200 dark:bg-[#161b22] dark:border-gray-700/40 px-3 py-2 border-b rounded-t-lg">
      <div className="flex gap-1.5 items-center">
        <div className="w-2.5 h-2.5 rounded-full bg-[#ff5f56]/80" />
        <div className="w-2.5 h-2.5 rounded-full bg-[#ffbd2e]/80" />
        <div className="w-2.5 h-2.5 rounded-full bg-[#27c93f]/80" />
        <span className="text-gray-500 text-[9px] uppercase tracking-widest font-semibold ml-1.5">bash</span>
      </div>
    </div>

    <div className="relative flex flex-col">
      <div className="px-4 py-3 overflow-x-auto rounded-b-lg">
        <div className="flex gap-2 items-start">
          <span className="text-pink-500/90 select-none">$</span>
          <code className="text-gray-500 dark:text-gray-200 whitespace-pre-wrap wrap-break-word flex-1 leading-relaxed">{code}</code>
        </div>
      </div>

      <div className="absolute inset-y-0 right-0 w-20 pointer-events-none flex flex-col items-end pt-2 pr-2">
        <div className="sticky top-3 pointer-events-auto">
          <CopyButton text={code} />
        </div>
      </div>
    </div>
  </div>
)

// 2. Fallback Standard Generic Code Blocks
const DefaultTerminal = ({ language, code, children }: { language: string; code: string; children: React.ReactNode }) => (
  <div className="my-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-[#0d1117] shadow-md w-full">
    <div className="flex items-center justify-between bg-gray-100 border-gray-200 dark:bg-[#161b22] dark:border-gray-700/40 px-3 py-2 border-b rounded-t-lg">
      <span className="text-gray-500 text-[10px] font-mono uppercase tracking-wider font-semibold">
        {language || 'code'}
      </span>
    </div>

    <div className="relative flex flex-col">
      <pre className="px-4 py-3 overflow-x-auto text-gray-800 dark:text-gray-100 font-mono text-[12.5px] leading-relaxed rounded-b-lg bg-gray-50 dark:bg-gray-900/50">
        {children}
      </pre>

      <div className="absolute inset-y-0 right-0 w-20 pointer-events-none flex flex-col items-end pt-2 pr-2">
        <div className="sticky top-3 pointer-events-auto">
          <CopyButton text={code} />
        </div>
      </div>
    </div>
  </div>
)

const preprocessContent = (rawText: string) => {
  if (!rawText) return ''

  // 1. Strip raw Qwen / LLM control tokens and commentary headers
  let text = rawText
    .replace(/commentary<\|message\|>/g, '')
    .replace(/<\|message\|>/g, '')
    .replace(/<\|end\|>/g, '')
    .replace(/<\|im_start\|>/g, '')
    .replace(/<\|im_end\|>/g, '')

  // 2. Normalize LaTeX math formula delimiters like ChatGPT:
  // Block math: \[ ... \] or \\[ ... \\]
  text = text.replace(/\\\\?\[([\s\S]*?)null?\\\\?\]/g, (_, math) => `\n\n$$\n${math.trim()}\n$$\n\n`)
  text = text.replace(/\\\\?\[([\s\S]*?)\\\\?\]/g, (_, math) => `\n\n$$\n${math.trim()}\n$$\n\n`)

  // Inline math: \( ... \) or \\( ... \\)
  text = text.replace(/\\\\?\(([\s\S]*?)\\\\?\)/g, (_, math) => `$${math.trim()}$`)

  // Clean trailing slash/backslash block artifacts like /.../ or \.../
  text = text.replace(/(^|\s)\/([^/\n]+)\/(\s|$)/g, '$1*$2*$3')

  return text
}

const MarkdownRenderer = ({ content, isUser }: MarkdownRendererProps) => {
  const baseText = isUser ? 'text-white' : 'text-gray-800 dark:text-gray-100'
  const cleanedContent = preprocessContent(content)

  return (
    <div className={`text-sm leading-relaxed break-words [overflow-wrap:anywhere] ${baseText}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => {
            const codeChild = React.Children.toArray(children)[0] as React.ReactElement<{
              className?: string
              children?: React.ReactNode
            }>
            const className = codeChild?.props?.className ?? ''
            const match = /language-(\w+)/.exec(className)
            const language = match?.[1] ?? ''
            const codeText = String(codeChild?.props?.children ?? '').replace(/\n$/, '')

            if (['bash', 'sh', 'shell'].includes(language)) {
              return <BashTerminal code={codeText} />
            }

            return (
              <DefaultTerminal language={language} code={codeText}>
                {children}
              </DefaultTerminal>
            )
          },
          code: ({ className, children, ...props }) => (
            <code
              className={`px-1.5 py-0.5 rounded text-[12px] font-mono break-all ${isUser
                ? 'bg-white/25 text-white'
                : 'bg-gray-100 text-pink-600 border border-gray-200 dark:bg-gray-800/80 dark:text-pink-400 dark:border-gray-700/40'
                } ${className ?? ''}`}
              {...props}
            >
              {children}
            </code>
          ),
          p: ({ children }) => <p className="mb-1.5 last:mb-0 leading-relaxed break-words [overflow-wrap:anywhere]">{children}</p>,
          a: ({ href, children, ...props }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className={isUser
                ? "font-bold hover:underline"
                : "text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 underline"
              }
              {...props}
            >
              {children}
            </a>
          ),
        }}
      >
        {cleanedContent}
      </ReactMarkdown>
    </div>
  )
}

export default MarkdownRenderer