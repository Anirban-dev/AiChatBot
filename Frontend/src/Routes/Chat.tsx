import { useState, useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { getChat } from '../API/Chat'
import type { ChatSummary } from '../API/Chat'
import Sidebar from '../Components/Sidebar'
import Navbar from '../Components/Navbar'
import { Msg } from '../Components/Msg'
import { ThinkingIndicator } from '../Components/ThinkingIndicator'

function Chat() {
  // 1. Initialize state by checking localStorage first, falling back to system preferences
  const [dark, setDark] = useState<boolean>(() => {
    const savedTheme = localStorage.getItem('theme')
    if (savedTheme) {
      return savedTheme === 'dark'
    }
    // Optional fallback: Match the user's OS light/dark theme default if nothing is saved yet
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  })

  const [collapsed, setCollapsed] = useState(window.innerWidth < 640)
  const [isMobile, setIsMobile] = useState(window.innerWidth < 640)
  const { chatId } = useParams()
  const [chat, setChat] = useState<ChatSummary | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let wasMobile = window.innerWidth < 640
    const handleResize = () => {
      const mobile = window.innerWidth < 640
      setIsMobile(mobile)
      if (mobile !== wasMobile) {
        setCollapsed(mobile)
        wasMobile = mobile
      }
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // Keep the fixed chat shell locked to the visible viewport on mobile (virtual keyboard & URL bar)
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return

    const syncViewportHeight = () => {
      document.documentElement.style.setProperty('--visual-viewport-height', `${vv.height}px`)
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0)
      }
    }

    syncViewportHeight()
    vv.addEventListener('resize', syncViewportHeight)
    vv.addEventListener('scroll', syncViewportHeight)
    return () => {
      vv.removeEventListener('resize', syncViewportHeight)
      vv.removeEventListener('scroll', syncViewportHeight)
      document.documentElement.style.removeProperty('--visual-viewport-height')
    }
  }, [])

  // 2. Synchronize theme switches with DOM tree and save state choices locally
  useEffect(() => {
    if (dark) {
      document.documentElement.classList.add('dark')
      localStorage.setItem('theme', 'dark')
    } else {
      document.documentElement.classList.remove('dark')
      localStorage.setItem('theme', 'light')
    }
  }, [dark])

  useEffect(() => {
    if (!chatId) {
      setChat(null)
      setLoading(false)
      return
    }
    const fetchChat = async () => {
      try {
        const data = await getChat(chatId)
        setChat(data)
      } catch (err) {
        console.error(err)
      } finally {
        setLoading(false)
      }
    }
    fetchChat()
  }, [chatId])

  // RENAME LISTENER
  useEffect(() => {
    const handleGlobalRename = (e: Event) => {
      const { chatId: renamedId, title: newTitle } = (e as CustomEvent).detail
      
      if (renamedId === chatId) {
        setChat((prev) => prev ? { ...prev, title: newTitle } : { id: renamedId, title: newTitle })
      }
    }

    window.addEventListener('chat-auto-renamed', handleGlobalRename)
    return () => window.removeEventListener('chat-auto-renamed', handleGlobalRename)
  }, [chatId])

  return (
    <div className="chat-app-shell flex" style={{ backgroundColor: 'var(--bg-page)' }}>
      <Sidebar
        isMobile={isMobile}
        collapsed={collapsed}
        setCollapsed={setCollapsed}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full min-h-0 overflow-hidden">
        <Navbar
          dark={dark}
          setDark={setDark}
          toggleSidebar={() => setCollapsed(false)}
          chatTitle={chat?.title}
        />

        <div className="flex-1 min-h-0 overflow-hidden" style={{ backgroundColor: 'var(--bg-chat)' }}>
          {loading ? (
            <div className="flex items-center justify-center h-full">
              <ThinkingIndicator label="Loading chat..." />
            </div>
          ) : (
            <Msg chatId={chatId!} />
          )}
        </div>
      </div>
    </div>
  )
}

export default Chat