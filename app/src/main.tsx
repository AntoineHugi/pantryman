import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from "react-router-dom";
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { AuthProvider } from './contexts/AuthContext';
import { FeedbackProvider } from './contexts/FeedbackContext';
import { itemMutationDefaults, listMutationDefaults } from './hooks/useGroceryLists';
import { planMutationDefaults } from './hooks/useMealPlans';
import { stockMutationDefaults } from './hooks/useStock';
import { resumeQueuedChanges } from './offlineQueue';
import { persistOptions, queryClient } from './queryClient';
import './index.css'
import App from './App.tsx'

// Before the cache is restored: changes saved while offline need these to be sent (offlineQueue.ts)
queryClient.setMutationDefaults(['items'], itemMutationDefaults(queryClient));
queryClient.setMutationDefaults(['list-changes'], listMutationDefaults(queryClient));
queryClient.setMutationDefaults(['plan-changes'], planMutationDefaults(queryClient));
queryClient.setMutationDefaults(['stock-changes'], stockMutationDefaults(queryClient));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
      // Sends changes left over from the last time, also those that were being sent when the app
      // closed (paused again if still offline). Not awaited: the provider shows no data until
      // onSuccess settles, which offline is never.
      onSuccess={() => resumeQueuedChanges(queryClient)}
    >
      <BrowserRouter>
        <AuthProvider>
          <FeedbackProvider>
            <App />
          </FeedbackProvider>
        </AuthProvider>
      </BrowserRouter>
    </PersistQueryClientProvider>
  </StrictMode>
);
