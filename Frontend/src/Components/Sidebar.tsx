import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Plus, MessageSquare, Trash2, ChevronRight, ChevronLeft, Edit2, Search, Pin, PinOff } from 'lucide-react'
import { allChat, deleteChat, renameChat } from '../API/Chat'
import type { ChatSummary } from '../API/Chat'
import { useEffect, useState } from 'react'
import { getCurrentUser } from '../Auth/authHelper'
import SearchModal from './SearchChat'

interface SidebarProps {
  isMobile: boolean
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
}

const Sidebar = ({ isMobile, collapsed, setCollapsed }: SidebarProps) => {
  const toggleSidebar = () => setCollapsed(!collapsed)

  const [chats, setChats] = useState<ChatSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState("")
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; chatId: string } | null>(null)
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('pinned_chat_ids')
      if (raw) return new Set(JSON.parse(raw) as string[])
    } catch { /* ignore */ }
    return new Set()
  })

  const currentUser = getCurrentUser() || { name: 'User', email: '' }
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const fetchChats = async () => {
      try {
        const data = await allChat()
        setChats(data)
      } catch (err) {
        console.error(err)
      } finally {
        setLoading(false)
      }
    }
    fetchChats()
  }, [location.pathname])

  // Listens for updates across components
  useEffect(() => {
    const handleAutoRename = (e: Event) => {
      const { chatId, title } = (e as CustomEvent).detail
      setChats(prev => prev.map(c => c.id === chatId ? { ...c, title } : c))
    }
    window.addEventListener('chat-auto-renamed', handleAutoRename)
    return () => window.removeEventListener('chat-auto-renamed', handleAutoRename)
  }, [])

  useEffect(() => {
    const handleClick = () => setContextMenu(null)
    window.addEventListener('click', handleClick)
    return () => window.removeEventListener('click', handleClick)
  }, [])

  const handleRightClick = (e: React.MouseEvent, chatId: string) => {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY, chatId })
  }

  const handleDelete = async () => {
    if (!contextMenu) return
    const chatId = contextMenu.chatId
    try {
      await deleteChat(chatId)
      setChats(prev => prev.filter(c => c.id !== chatId))
      setPinnedIds(prev => {
        if (!prev.has(chatId)) return prev
        const next = new Set(prev)
        next.delete(chatId)
        try { localStorage.setItem('pinned_chat_ids', JSON.stringify([...next])) } catch { /* ignore */ }
        return next
      })
      if (location.pathname.includes(chatId)) navigate('/')
    } catch (err) {
      console.error(err)
    } finally {
      setContextMenu(null)
    }
  }
  
  const handleRenameClick = () => {
    if (!contextMenu) return
    setRenamingChatId(contextMenu.chatId)
    const chat = chats.find(c => c.id === contextMenu.chatId)
    setNewTitle(chat?.title || "")
    setContextMenu(null)
  }

  const handlePinToggle = () => {
    if (!contextMenu) return
    const chatId = contextMenu.chatId
    setPinnedIds(prev => {
      const next = new Set(prev)
      if (next.has(chatId)) next.delete(chatId)
      else next.add(chatId)
      try { localStorage.setItem('pinned_chat_ids', JSON.stringify([...next])) } catch { /* ignore */ }
      return next
    })
    setContextMenu(null)
  }

  const handleRenameSubmit = async (e: React.FormEvent, chatId: string) => {
    e.preventDefault()
    if (!newTitle.trim()) return setRenamingChatId(null)
    try {
      await renameChat(chatId, newTitle)
      
      window.dispatchEvent(new CustomEvent('chat-auto-renamed', {
        detail: { chatId, title: newTitle }
      }))

      setChats(prev => prev.map(c => c.id === chatId ? { ...c, title: newTitle } : c))
    } catch (err) {
      console.error(err)
    } finally {
      setRenamingChatId(null)
    }
  }

  const groupChats = (chatsList: ChatSummary[]) => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)
    const weekAgo = new Date(today)
    weekAgo.setDate(weekAgo.getDate() - 7)

    const groups: Record<string, ChatSummary[]> = {
      Today: [],
      Yesterday: [],
      'Previous 7 days': [],
      Older: [],
    }

    chatsList.forEach(chat => {
      const d = new Date(chat.createdAt || Date.now())
      d.setHours(0, 0, 0, 0)
      if (d >= today) groups['Today'].push(chat)
      else if (d >= yesterday) groups['Yesterday'].push(chat)
      else if (d >= weekAgo) groups['Previous 7 days'].push(chat)
      else groups['Older'].push(chat)
    })

    return Object.entries(groups).filter(([, items]) => items.length > 0)
  }

  const pinnedChats = chats.filter(c => pinnedIds.has(c.id))
  const unpinnedChats = chats.filter(c => !pinnedIds.has(c.id))
  const grouped = groupChats(unpinnedChats)

  return (
    <>
      {isMobile && !collapsed && (
        <div
          className="fixed inset-0 bg-black/50 z-40 backdrop-blur-sm transition-opacity duration-300"
          onClick={() => setCollapsed(true)}
        />
      )}

      {/* ◄ FIXED BELOW: Changed transition-all to transition-[width,transform] */}
      <div
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderRight: '1px solid var(--border-medium)'
        }}
        className={`
          h-screen flex flex-col transition-[width,transform] duration-300 ease-in-out
          ${isMobile
            ? `fixed top-0 left-0 z-50 w-72 transform ${collapsed ? '-translate-x-full' : 'translate-x-0'}`
            : `${collapsed ? 'w-20' : 'w-72'}`
          }
        `}
      >
        <div className="flex items-center justify-between px-4 py-4 h-16" style={{ borderBottom: '1px solid var(--border-medium)' }}>
          <div className={`overflow-hidden transition-all duration-200 ${collapsed ? 'w-0 opacity-0' : 'w-auto opacity-100'}`}>
            <span className="text-base font-bold tracking-tight pl-1" style={{ color: 'var(--text-primary)' }}>ChatAI</span>
          </div>
          <button
            onClick={toggleSidebar}
            className="p-2 rounded-xl transition-all cursor-pointer shrink-0"
            style={{ color: 'var(--text-secondary)' }}
            onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
            onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        </div>

        <div className="px-3 pt-4 pb-2 space-y-1.5">
          <Link
            to="/"
            className={`flex items-center gap-3 px-4 py-3 rounded-xl
              text-sm font-semibold shadow-sm transition-all duration-200 cursor-pointer
              ${collapsed ? 'justify-center px-3 py-3' : ''}
            `}
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border-medium)',
              color: 'var(--text-primary)'
            }}
          >
            <Plus size={18} className="shrink-0 text-amber-500" />
            <span className={`transition-all duration-200 whitespace-nowrap ${collapsed ? 'hidden' : 'block'}`}>
              New chat
            </span>
          </Link>

          <button
            onClick={() => setIsSearchOpen(true)}
            className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl
              text-xs font-medium transition-all duration-200 cursor-pointer
              ${collapsed ? 'justify-center px-3' : ''}
            `}
            style={{
              backgroundColor: 'var(--border-light)',
              border: '1px solid var(--border-medium)',
              color: 'var(--text-secondary)'
            }}
          >
            <Search size={16} className="shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <span className={`transition-all duration-200 whitespace-nowrap ${collapsed ? 'hidden' : 'block'}`}>
              Search history...
            </span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-4 custom-scrollbar">
          {loading ? (
            <div className="space-y-3 px-1">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-10 bg-gray-200 dark:bg-gray-800 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : collapsed ? (
            <div className="space-y-2">
              {chats.map(chat => (
                <NavLink
                  key={chat.id}
                  to={`/${chat.id}`}
                  onContextMenu={e => handleRightClick(e, chat.id)}
                  title={!chat.title || chat.title === chat.id ? 'New Chat' : chat.title}
                  className={({ isActive }) =>
                    `flex items-center justify-center p-3 rounded-xl transition-all duration-200 cursor-pointer ${
                      isActive
                        ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 font-medium'
                        : 'text-gray-500 dark:text-gray-400 hover:bg-gray-200/50 dark:hover:bg-gray-800/40 hover:text-gray-900 dark:hover:text-white'
                    }`
                  }
                >
                  <MessageSquare size={18} />
                </NavLink>
              ))}
            </div>
          ) : (
            <>
              {pinnedChats.length > 0 && (
                <div className="space-y-1.5">
                  <p className="px-3 text-[11px] font-bold uppercase tracking-wider flex items-center gap-1" style={{ color: 'var(--accent)', opacity: 0.7 }}>
                    <Pin size={10} className="inline" /> Pinned
                  </p>
                  <div className="space-y-0.5">
                    {pinnedChats.map(chat => (
                      renamingChatId === chat.id ? (
                        <form
                          key={chat.id}
                          onSubmit={(e) => handleRenameSubmit(e, chat.id)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-xl"
                          style={{ backgroundColor: 'var(--border-light)', border: '1px solid var(--accent)', opacity: 0.5 }}
                        >
                          <MessageSquare size={16} className="shrink-0 text-amber-500" />
                          <input
                            autoFocus
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            onBlur={() => setRenamingChatId(null)}
                            onKeyDown={(e) => { if (e.key === 'Escape') setRenamingChatId(null) }}
                            className="w-full bg-transparent text-sm outline-none font-medium border-none p-0 focus:ring-0"
                            style={{ color: 'var(--text-primary)' }}
                          />
                        </form>
                      ) : (
                        <NavLink
                          key={chat.id}
                          to={`/${chat.id}`}
                          onContextMenu={e => handleRightClick(e, chat.id)}
                          className={({ isActive }) =>
                            `group flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all duration-200 cursor-pointer ${
                              isActive
                                ? 'bg-amber-500/15 dark:bg-amber-500/10 font-semibold'
                                : 'hover:bg-amber-500/8 dark:hover:bg-white/5'
                            }`
                          }
                          style={({ isActive }) => ({
                            color: isActive ? 'var(--accent)' : 'var(--text-secondary)'
                          })}
                        >
                          <Pin size={14} className="shrink-0 text-amber-500/80" />
                          <span className="truncate flex-1">
                            {!chat.title || chat.title === chat.id ? 'New Chat' : chat.title}
                          </span>
                        </NavLink>
                      )
                    ))}
                  </div>
                </div>
              )}
              {grouped.map(([label, items]) => (
                <div key={label} className="space-y-1.5">
                  <p className="px-3 text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--accent)', opacity: 0.7 }}>
                    {label}
                  </p>
                  <div className="space-y-0.5">
                    {items.map(chat => (
                      renamingChatId === chat.id ? (
                        <form
                          key={chat.id}
                          onSubmit={(e) => handleRenameSubmit(e, chat.id)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-xl"
                          style={{ backgroundColor: 'var(--border-light)', border: '1px solid var(--accent)', opacity: 0.5 }}
                        >
                          <MessageSquare size={16} className="shrink-0 text-amber-500" />
                          <input
                            autoFocus
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            onBlur={() => setRenamingChatId(null)}
                            onKeyDown={(e) => { if (e.key === 'Escape') setRenamingChatId(null) }}
                            className="w-full bg-transparent text-sm outline-none font-medium border-none p-0 focus:ring-0"
                            style={{ color: 'var(--text-primary)' }}
                          />
                        </form>
                      ) : (
                        <NavLink
                          key={chat.id}
                          to={`/${chat.id}`}
                          onContextMenu={e => handleRightClick(e, chat.id)}
                          className={({ isActive }) =>
                            `group flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all duration-200 cursor-pointer ${
                              isActive
                                ? 'bg-amber-500/15 dark:bg-amber-500/10 font-semibold'
                                : 'hover:bg-amber-500/8 dark:hover:bg-white/5'
                            }`
                          }
                          style={({ isActive }) => ({
                            color: isActive ? 'var(--accent)' : 'var(--text-secondary)'
                          })}
                        >
                          <MessageSquare size={16} className="shrink-0 opacity-60 group-hover:opacity-100 transition-opacity" />
                          <span className="truncate flex-1">
                            {!chat.title || chat.title === chat.id ? 'New Chat' : chat.title}
                          </span>
                        </NavLink>
                      )
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>

        {!collapsed && (
          <div className="px-3 py-3" style={{ borderTop: '1px solid var(--border-medium)' }}>
            <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all duration-200"
              onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
              onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
            >
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white text-xs font-bold shrink-0 shadow-sm">
                {currentUser.name.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{currentUser.name}</p>
                <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>{currentUser.email}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {contextMenu && (
        <div
          style={{ top: contextMenu.y, left: contextMenu.x, backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-medium)' }}
          className="fixed z-50 rounded-2xl shadow-2xl py-1.5 min-w-44 backdrop-blur-md"
        >
          <button
            onClick={handlePinToggle}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer rounded-xl mx-auto"
            style={{ color: 'var(--text-primary)' }}
            onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
            onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            {pinnedIds.has(contextMenu.chatId) ? <PinOff size={15} style={{ color: 'var(--text-secondary)' }} /> : <Pin size={15} style={{ color: 'var(--text-secondary)' }} />}
            {pinnedIds.has(contextMenu.chatId) ? 'Unpin' : 'Pin'}
          </button>
          <button
            onClick={handleRenameClick}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer rounded-xl mx-auto"
            style={{ color: 'var(--text-primary)' }}
            onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
            onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
          >
            <Edit2 size={15} style={{ color: 'var(--text-secondary)' }} />
            Rename
          </button>
          <button
            onClick={handleDelete}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm font-medium text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors cursor-pointer rounded-xl mx-auto"
          >
            <Trash2 size={15} />
            Delete
          </button>
        </div>
      )}

      <SearchModal 
        isOpen={isSearchOpen} 
        onClose={() => setIsSearchOpen(false)} 
        recentChats={chats.slice(0, 5)} 
      />
    </>
  )
}

export default Sidebar