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
          borderRight: '1px solid var(--border-light)'
        }}
        className={`
          h-full flex flex-col transition-[width,transform] duration-300 ease-in-out
          ${isMobile
            ? `fixed top-0 bottom-0 left-0 z-50 w-72 transform ${collapsed ? '-translate-x-full' : 'translate-x-0'}`
            : `${collapsed ? 'w-[68px]' : 'w-68'}`
          }
        `}
      >
        <div className="flex items-center justify-between px-4 h-14 shrink-0" style={{ borderBottom: '1px solid var(--border-light)' }}>
          <div className={`flex items-center gap-2.5 overflow-hidden transition-all duration-200 ${collapsed ? 'w-0 opacity-0' : 'w-auto opacity-100'}`}>
            <img src="/logo.png" alt="ChatAI" className="w-7 h-7 rounded-lg object-cover shrink-0 shadow-xs ring-1 ring-black/10 dark:ring-white/15" />
            <span className="text-sm font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>ChatAI</span>
          </div>
          <button
            onClick={toggleSidebar}
            className="p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: 'var(--text-secondary)' }}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}
          </button>
        </div>

        <div className="px-3 pt-3 pb-2 space-y-1.5">
          <Link
            to="/"
            className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl
              text-sm font-medium transition-all duration-150 cursor-pointer
              bg-white dark:bg-white/[0.06] hover:bg-slate-50 dark:hover:bg-white/[0.1]
              border border-slate-200/80 dark:border-white/[0.08] shadow-2xs
              ${collapsed ? 'justify-center px-2.5' : ''}
            `}
            style={{ color: 'var(--text-primary)' }}
          >
            <Plus size={16} className="shrink-0 text-indigo-500 dark:text-indigo-400" />
            <span className={`transition-all duration-200 whitespace-nowrap ${collapsed ? 'hidden' : 'block'}`}>
              New chat
            </span>
          </Link>

          <button
            onClick={() => setIsSearchOpen(true)}
            className={`w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl
              text-xs font-medium transition-all duration-150 cursor-pointer
              hover:bg-black/[0.04] dark:hover:bg-white/[0.05]
              border border-transparent hover:border-slate-200/70 dark:hover:border-white/[0.07]
              ${collapsed ? 'justify-center px-2.5' : ''}
            `}
            style={{ color: 'var(--text-secondary)' }}
          >
            <Search size={15} className="shrink-0 opacity-75" />
            <span className={`transition-all duration-200 whitespace-nowrap ${collapsed ? 'hidden' : 'block'}`}>
              Search chats…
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
                    `flex items-center justify-center p-2.5 rounded-xl transition-all duration-150 cursor-pointer ${
                      isActive
                        ? 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 font-medium'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-black/5 dark:hover:bg-white/5 hover:text-slate-900 dark:hover:text-white'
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
                <div className="space-y-1">
                  <p className="px-3 text-[10.5px] font-semibold uppercase tracking-wider flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                    <Pin size={10} className="inline text-indigo-500 dark:text-indigo-400" /> Pinned
                  </p>
                  <div className="space-y-0.5">
                    {pinnedChats.map(chat => (
                      renamingChatId === chat.id ? (
                        <form
                          key={chat.id}
                          onSubmit={(e) => handleRenameSubmit(e, chat.id)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-indigo-500/50 bg-indigo-500/5"
                        >
                          <MessageSquare size={15} className="shrink-0 text-indigo-500" />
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
                            `group flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
                              isActive
                                ? 'bg-indigo-500/10 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-medium'
                                : 'text-slate-600 dark:text-slate-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-slate-200'
                            }`
                          }
                        >
                          <Pin size={13} className="shrink-0 text-indigo-500/80 dark:text-indigo-400/80" />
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
                <div key={label} className="space-y-1">
                  <p className="px-3 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    {label}
                  </p>
                  <div className="space-y-0.5">
                    {items.map(chat => (
                      renamingChatId === chat.id ? (
                        <form
                          key={chat.id}
                          onSubmit={(e) => handleRenameSubmit(e, chat.id)}
                          className="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-indigo-500/50 bg-indigo-500/5"
                        >
                          <MessageSquare size={15} className="shrink-0 text-indigo-500" />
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
                            `group flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] transition-all duration-150 cursor-pointer ${
                              isActive
                                ? 'bg-indigo-500/10 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-medium'
                                : 'text-slate-600 dark:text-slate-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-slate-200'
                            }`
                          }
                        >
                          <MessageSquare size={15} className="shrink-0 opacity-55 group-hover:opacity-90 transition-opacity" />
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
          <div className="px-3 py-2.5" style={{ borderTop: '1px solid var(--border-light)' }}>
            <div className="flex items-center gap-3 px-2.5 py-2 rounded-xl cursor-pointer transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]">
              <div className="w-8 h-8 rounded-full bg-linear-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white text-xs font-semibold shrink-0 shadow-xs">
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