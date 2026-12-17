import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Sun, Moon, Menu, ChevronDown } from 'lucide-react'
import { logout } from '../API/Login'
import AccountModal from './AccModal'
import { getCurrentUser } from '../Auth/authHelper'
import InPageSearch from './InPageSearch'

interface NavbarProps {
  dark: boolean
  setDark: (v: boolean) => void
  toggleSidebar: () => void
  chatTitle?: string
}

type Tab = 'details' | 'credentials' | 'accounts'

const Navbar = ({ dark, setDark, toggleSidebar, chatTitle }: NavbarProps) => {
  const navigate = useNavigate()
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [modalInitialTab, setModalInitialTab] = useState<Tab>('details')
  const dropdownRef = useRef<HTMLDivElement>(null)
  const [currentUser] = useState(getCurrentUser() || { name: 'Guest', email: '' })

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const openModal = (tab: Tab = 'details') => {
    setModalInitialTab(tab)
    setDropdownOpen(false)
    setModalOpen(true)
  }

  const handleSave = async (data: { name?: string; currentPassword?: string; newPassword?: string }) => {
    console.log('Saving:', data)
  }

  return (
    <>
      <div
        className="w-full h-14 px-4 sm:px-5 flex items-center justify-between shrink-0 select-none backdrop-blur-md z-20"
        style={{
          backgroundColor: 'var(--bg-navbar)',
          borderBottom: '1px solid var(--border-light)'
        }}
      >
        
        {/* Left Elements */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            className="sm:hidden p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: 'var(--text-secondary)' }}
            onClick={toggleSidebar}
            aria-label="Open sidebar"
          >
            <Menu size={18} />
          </button>
          {chatTitle ? (
            <div className="hidden sm:flex items-center gap-2 min-w-0">
              <p className="text-sm font-medium truncate max-w-80" style={{ color: 'var(--text-primary)' }}>
                {chatTitle}
              </p>
            </div>
          ) : (
            <div className="hidden sm:flex items-center gap-2">
              <span className="text-xs font-medium px-2.5 py-1 rounded-full border border-slate-200/80 dark:border-white/10 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-white/[0.03]">
                New conversation
              </span>
            </div>
          )}
        </div>

        {/* Center/Right Dynamic Actions Layout */}
        <div className="flex items-center gap-1.5">
          
          {/* DELEGATED SELF-CONTAINED SEARCH ELEMENT */}
          <InPageSearch chatTitle={chatTitle} />

          {/* Theme control toggle */}
          <button
            onClick={() => setDark(!dark)}
            className="p-2 rounded-xl transition-colors cursor-pointer hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: 'var(--text-secondary)' }}
            title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>

          {/* Avatar menu setup */}
          <div className="relative ml-1" ref={dropdownRef}>
            <button
              onClick={() => setDropdownOpen(v => !v)}
              className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              <div className="w-7 h-7 rounded-full bg-linear-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white text-xs font-semibold select-none shadow-xs">
                {currentUser.name.charAt(0).toUpperCase()}
              </div>
              <ChevronDown
                size={13}
                className={`text-slate-400 transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {dropdownOpen && (
              <div
                className="absolute right-0 mt-1.5 w-56 rounded-xl shadow-2xl overflow-hidden z-50"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: '1px solid var(--border-medium)'
                }}
              >
                <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: '1px solid var(--border-light)' }}>
                  <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white text-sm font-semibold shrink-0">
                    {currentUser.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>{currentUser.name}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>{currentUser.email}</p>
                  </div>
                </div>

                <div className="py-1">
                  <button
                    onClick={() => openModal('details')}
                    className="w-full text-left px-4 py-2 text-sm transition-colors cursor-pointer"
                    style={{ color: 'var(--text-primary)' }}
                    onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
                    onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
                  >
                    Account details
                  </button>
                  <button
                    onClick={() => openModal('accounts')}
                    className="w-full text-left px-4 py-2 text-sm transition-colors cursor-pointer"
                    style={{ color: 'var(--text-primary)' }}
                    onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
                    onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
                  >
                    Switch account
                  </button>
                </div>

                <div className="py-1">
                  <button
                    onClick={() => { setDropdownOpen(false); navigate('/user') }}
                    className="w-full text-left px-4 py-2 text-sm transition-colors cursor-pointer"
                    style={{ color: 'var(--text-primary)' }}
                    onMouseEnter={e => (e.currentTarget.style.backgroundColor = 'var(--border-light)')}
                    onMouseLeave={e => (e.currentTarget.style.backgroundColor = 'transparent')}
                  >
                    Usage
                  </button>
                </div>
                <div className="py-1" style={{ borderTop: '1px solid var(--border-light)' }}>
                  <button
                    onClick={() => { setDropdownOpen(false); logout() }}
                    className="w-full text-left px-4 py-2 text-sm text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                  >
                    Log out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <AccountModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        user={currentUser}
        onLogout={logout}
        onSave={handleSave}
        initialTab={modalInitialTab}
      />
    </>
  )
}

export default Navbar