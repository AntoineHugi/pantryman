import { Link, NavLink, useLocation, useSearchParams } from 'react-router-dom';
import type { Storage } from '../../api/types';
import { isStorage } from '../../utils/stock';
import { BookIcon, CalendarIcon, FridgeIcon, JarIcon, ListIcon, SnowflakeIcon } from '../icons';

const STORAGE_TABS: { id: Storage; label: string; icon: React.ReactNode }[] = [
  { id: 'fridge', label: 'Fridge', icon: <FridgeIcon /> },
  { id: 'freezer', label: 'Freezer', icon: <SnowflakeIcon /> },
  { id: 'dry', label: 'Dry storage', icon: <JarIcon /> },
];

// The app's main sections, at the bottom of the screen where thumbs reach. In the Pantry (opened
// from the menu), its three storage spaces instead.
export default function TabBar() {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();

  if (pathname === '/pantry') {
    const raw = searchParams.get('storage');
    const current = isStorage(raw) ? raw : 'fridge';
    return (
      <nav className="tab-bar" aria-label="Pantry">
        {STORAGE_TABS.map((tab) => (
          <Link
            key={tab.id}
            to={`/pantry?storage=${tab.id}`}
            replace
            className={`tab-bar-link${tab.id === current ? ' active' : ''}`}
            aria-current={tab.id === current ? 'page' : undefined}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <nav className="tab-bar" aria-label="Sections">
      <NavLink to="/lists" className="tab-bar-link">
        <ListIcon />
        <span>Lists</span>
      </NavLink>
      <NavLink to="/recipes" className="tab-bar-link">
        <BookIcon />
        <span>Recipes</span>
      </NavLink>
      <NavLink to="/plans" className="tab-bar-link">
        <CalendarIcon />
        <span>Plan</span>
      </NavLink>
    </nav>
  );
}
