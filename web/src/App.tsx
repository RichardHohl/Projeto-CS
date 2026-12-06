import type { ReactElement } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import Login from './pages/Login'
import Upload from './pages/Upload'
import Matches from './pages/Matches'
import MatchDetail from './pages/MatchDetail'
import PlayerMatch from './pages/PlayerMatch'
import Replay from './pages/Replay'

function RequireAuth({ children }: { children: ReactElement }) {
  const { session, loading } = useAuth()
  if (loading) return <div className="center muted">Carregando...</div>
  if (!session) return <Navigate to="/login" replace />
  return children
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Upload />
          </RequireAuth>
        }
      />
      <Route
        path="/matches"
        element={
          <RequireAuth>
            <Matches />
          </RequireAuth>
        }
      />
      <Route
        path="/matches/:id"
        element={
          <RequireAuth>
            <MatchDetail />
          </RequireAuth>
        }
      />
      <Route
        path="/matches/:id/replay"
        element={
          <RequireAuth>
            <Replay />
          </RequireAuth>
        }
      />
      <Route
        path="/matches/:id/player/:steamid"
        element={
          <RequireAuth>
            <PlayerMatch />
          </RequireAuth>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
