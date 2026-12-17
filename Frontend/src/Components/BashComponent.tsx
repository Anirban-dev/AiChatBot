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
  <div className="my-3 rounded-xl border font-mono bg-slate-950 border-slate-800/80 text-slate-200 shadow-sm w-full overflow-hidden">
    <div className="flex items-center justify-between bg-slate-900/90 border-b border-slate-800/80 px-3.5 py-2">
      <div className="flex gap-1.5 items-center">
        <div className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
        <div className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
        <div className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
        <span className="text-slate-400 text-[10px] uppercase tracking-widest font-semibold ml-2">bash</span>
      </div>
      <CopyButton text={code} />
    </div>

    <div className="px-4 py-3 overflow-x-auto text-[12.5px] leading-relaxed">
      <div className="flex gap-2 items-start">
        <span className="text-indigo-400 select-none">$</span>
        <code className="text-slate-100 whitespace-pre-wrap wrap-break-word flex-1 font-mono bg-transparent p-0 border-0">{code}</code>
      </div>
    </div>
  </div>
)

// 2. Fallback Standard Generic Code Blocks
const DefaultTerminal = ({ language, code, children }: { language: string; code: string; children: React.ReactNode }) => (
  <div className="my-3 rounded-xl border border-slate-200/90 dark:border-white/10 bg-slate-50 dark:bg-[#11131a] shadow-xs w-full overflow-hidden">
    <div className="flex items-center justify-between bg-slate-100/80 dark:bg-white/[0.04] border-b border-slate-200/80 dark:border-white/8 px-3.5 py-2">
      <span className="text-slate-500 dark:text-slate-400 text-[10.5px] font-mono uppercase tracking-wider font-semibold">
        {language || 'code'}
      </span>
      <CopyButton text={code} />
    </div>

    <pre className="px-4 py-3 overflow-x-auto text-slate-800 dark:text-slate-200 font-mono text-[12.5px] leading-relaxed [&_code]:bg-transparent [&_code]:p-0 [&_code]:border-0 [&_code]:text-inherit [&_code]:rounded-none [&_code]:text-[12.5px]">
      {children}
    </pre>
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
  const baseText = isUser ? 'text-slate-900 dark:text-slate-100' : 'text-slate-800 dark:text-slate-200'
  const cleanedContent = preprocessContent(content)

  return (
    <div className={`text-[14.5px] leading-[1.7] break-words [overflow-wrap:anywhere] ${baseText}`}>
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
          code: ({ className, children, ...props }) => {
            const isBlock = Boolean(className?.startsWith('language-'))
            if (isBlock) {
              return (
                <code className={`font-mono ${className ?? ''}`} {...props}>
                  {children}
                </code>
              )
            }
            return (
              <code
                className={`px-1.5 py-0.5 rounded-md text-[12.5px] font-mono break-all ${
                  isUser
                    ? 'bg-black/8 dark:bg-white/12 text-slate-900 dark:text-slate-100'
                    : 'bg-slate-100 text-indigo-700 border border-slate-200/80 dark:bg-white/[0.08] dark:text-indigo-300 dark:border-white/10'
                } ${className ?? ''}`}
                {...props}
              >
                {children}
              </code>
            )
          },
          h1: ({ children }) => <h1 className="text-xl font-bold tracking-tight mt-5 mb-2.5 first:mt-0 text-slate-900 dark:text-white">{children}</h1>,
          h2: ({ children }) => <h2 className="text-lg font-semibold tracking-tight mt-4 mb-2 first:mt-0 text-slate-900 dark:text-white">{children}</h2>,
          h3: ({ children }) => <h3 className="text-[15.5px] font-semibold mt-3.5 mb-1.5 first:mt-0 text-slate-900 dark:text-white">{children}</h3>,
          p: ({ children }) => <p className="mb-3 last:mb-0 leading-[1.7] break-words [overflow-wrap:anywhere]">{children}</p>,
          ul: ({ children }) => <ul className="list-disc pl-5 mb-3 space-y-1.5 last:mb-0">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 mb-3 space-y-1.5 last:mb-0">{children}</ol>,
          li: ({ children }) => <li className="leading-[1.65]">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-3 pl-3.5 border-l-2 border-indigo-400/70 dark:border-indigo-500/60 text-slate-600 dark:text-slate-300 bg-slate-50/70 dark:bg-white/[0.025] py-2 pr-3 rounded-r-lg">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-4 border-slate-200 dark:border-white/10" />,
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">
              <table className="w-full text-left text-xs border-collapse">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-slate-50 dark:bg-white/[0.04] border-b border-slate-200 dark:border-white/10">{children}</thead>,
          th: ({ children }) => <th className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-200">{children}</th>,
          td: ({ children }) => <td className="px-3 py-2 border-t border-slate-100 dark:border-white/6">{children}</td>,
          a: ({ href, children, ...props }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 underline underline-offset-2"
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