import { useCallback, useEffect, useState } from 'react';
import {
  type ApiKeyGrantRecord,
  Batch4ApiError,
  type Batch4HealthResponse,
  type BillingEntitlementRecord,
  type E2eeAuditLedgerRecord,
  type OnboardingSessionRecord,
  type StoragePartitionRecord,
  createApiKeyGrant,
  createBillingEntitlement,
  createE2eeAuditEntry,
  createOnboardingSession,
  createStoragePartition,
  deleteApiKeyGrant,
  deleteBillingEntitlement,
  deleteE2eeAuditEntry,
  deleteOnboardingSession,
  deleteStoragePartition,
  getF16Health,
  getF17Health,
  getF18Health,
  getF19Health,
  getF20Health,
  listApiKeyGrants,
  listBillingEntitlements,
  listE2eeAuditEntries,
  listOnboardingSessions,
  listStoragePartitions,
  updateApiKeyGrant,
  updateBillingEntitlement,
  updateE2eeAuditEntry,
  updateOnboardingSession,
  updateStoragePartition,
} from '@/api/Prod/batch4ProdApi';

export type Batch4TabId = 'f16' | 'f17' | 'f18' | 'f19' | 'f20';

function makeKey(prefix: string): string {
  return `${prefix}-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatErr(err: unknown): string {
  if (err instanceof Batch4ApiError) {
    return `${err.code} (${String(err.status)}): ${err.message}`;
  }
  return err instanceof Error ? err.message : 'Unexpected error occurred.';
}

export function useBatch4ProdWorkbench() {
  const [activeTab, setActiveTab] = useState<Batch4TabId>('f16');
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [health, setHealth] = useState<Batch4HealthResponse | null>(null);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [grants, setGrants] = useState<ApiKeyGrantRecord[]>([]);
  const [partitions, setPartitions] = useState<StoragePartitionRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<E2eeAuditLedgerRecord[]>(
    []
  );
  const [sessions, setSessions] = useState<OnboardingSessionRecord[]>([]);
  const [entitlements, setEntitlements] = useState<BillingEntitlementRecord[]>(
    []
  );

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        if (activeTab === 'f16') {
          const [h, items] = await Promise.all([
            getF16Health(),
            listApiKeyGrants(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setGrants(items);
          }
        } else if (activeTab === 'f17') {
          const [h, items] = await Promise.all([
            getF17Health(),
            listStoragePartitions(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setPartitions(items);
          }
        } else if (activeTab === 'f18') {
          const [h, items] = await Promise.all([
            getF18Health(),
            listE2eeAuditEntries(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setLedgerEntries(items);
          }
        } else if (activeTab === 'f19') {
          const [h, items] = await Promise.all([
            getF19Health(),
            listOnboardingSessions(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setSessions(items);
          }
        } else {
          const [h, items] = await Promise.all([
            getF20Health(),
            listBillingEntitlements(),
          ]);
          if (!cancelled) {
            setHealth(h);
            setEntitlements(items);
          }
        }
      } catch (err) {
        if (!cancelled) setErrorMessage(formatErr(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void Promise.resolve().then(() => {
      if (!cancelled) {
        setLoading(true);
        setErrorMessage(null);
      }
      return run();
    });

    return () => {
      cancelled = true;
    };
  }, [activeTab, refreshTick]);

  const selectTab = useCallback((tab: Batch4TabId) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setActiveTab(tab);
  }, []);

  const refresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  const addGrant = useCallback(async (grantName: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createApiKeyGrant(
        {
          sdk_target: 'typescript-v1',
          grant_name: grantName,
          scopes: ['read', 'write'],
        },
        makeKey('f16')
      );
      setGrants((prev) => [created, ...prev]);
      setSuccessMessage(`Issued SDK grant "${created.grant_name}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const rotateGrant = useCallback(async (row: ApiKeyGrantRecord) => {
    try {
      const updated = await updateApiKeyGrant(row.id, {
        status: 'rotated',
        expected_version: row.version,
      });
      setGrants((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setSuccessMessage('Rotated SDK grant.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeGrant = useCallback(async (id: string) => {
    try {
      await deleteApiKeyGrant(id);
      setGrants((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted SDK grant.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addPartition = useCallback(
    async (tableName: string, partitionKey: string) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createStoragePartition(
          {
            table_name: tableName,
            partition_key: partitionKey,
            retention_days: 365,
          },
          makeKey('f17')
        );
        setPartitions((prev) => [created, ...prev]);
        setSuccessMessage(`Registered partition "${created.partition_key}".`);
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const archivePartition = useCallback(async (row: StoragePartitionRecord) => {
    try {
      const updated = await updateStoragePartition(row.id, {
        status: 'archived',
        expected_version: row.version,
      });
      setPartitions((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Archived partition.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removePartition = useCallback(async (id: string) => {
    try {
      await deleteStoragePartition(id);
      setPartitions((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted partition.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addLedgerEntry = useCallback(
    async (resourceId: string, secretPayload: string) => {
      setErrorMessage(null);
      setSuccessMessage(null);
      try {
        const created = await createE2eeAuditEntry(
          {
            vault_resource_id: resourceId,
            action_type: 'seal',
            secret_payload: secretPayload,
          },
          makeKey('f18')
        );
        setLedgerEntries((prev) => [created, ...prev]);
        setSuccessMessage('Sealed E2EE audit entry.');
        return true;
      } catch (err) {
        setErrorMessage(formatErr(err));
        return false;
      }
    },
    []
  );

  const verifyLedgerEntry = useCallback(async (row: E2eeAuditLedgerRecord) => {
    try {
      const updated = await updateE2eeAuditEntry(row.id, {
        status: 'verified',
        expected_version: row.version,
      });
      setLedgerEntries((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Verified E2EE audit entry.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeLedgerEntry = useCallback(async (id: string) => {
    try {
      await deleteE2eeAuditEntry(id);
      setLedgerEntries((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted E2EE audit entry.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addSession = useCallback(async (templateSlug: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createOnboardingSession(
        { source_platform: 'myfitnesspal', template_slug: templateSlug },
        makeKey('f19')
      );
      setSessions((prev) => [created, ...prev]);
      setSuccessMessage(`Started onboarding "${created.template_slug}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const completeSession = useCallback(async (row: OnboardingSessionRecord) => {
    try {
      const updated = await updateOnboardingSession(row.id, {
        status: 'completed',
        expected_version: row.version,
      });
      setSessions((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Completed onboarding session.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeSession = useCallback(async (id: string) => {
    try {
      await deleteOnboardingSession(id);
      setSessions((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted onboarding session.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const addEntitlement = useCallback(async (metricName: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const created = await createBillingEntitlement(
        {
          plan_tier: 'pro',
          metric_name: metricName,
          quota_limit: 1000,
          usage_consumed: 10,
        },
        makeKey('f20')
      );
      setEntitlements((prev) => [created, ...prev]);
      setSuccessMessage(`Created entitlement "${created.metric_name}".`);
      return true;
    } catch (err) {
      setErrorMessage(formatErr(err));
      return false;
    }
  }, []);

  const incrementUsage = useCallback(async (row: BillingEntitlementRecord) => {
    try {
      const updated = await updateBillingEntitlement(row.id, {
        usage_consumed: row.usage_consumed + 50,
        expected_version: row.version,
      });
      setEntitlements((prev) =>
        prev.map((x) => (x.id === updated.id ? updated : x))
      );
      setSuccessMessage('Updated metered usage.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  const removeEntitlement = useCallback(async (id: string) => {
    try {
      await deleteBillingEntitlement(id);
      setEntitlements((prev) => prev.filter((x) => x.id !== id));
      setSuccessMessage('Deleted billing entitlement.');
    } catch (err) {
      setErrorMessage(formatErr(err));
    }
  }, []);

  return {
    activeTab,
    loading,
    errorMessage,
    successMessage,
    health,
    grants,
    partitions,
    ledgerEntries,
    sessions,
    entitlements,
    selectTab,
    refresh,
    addGrant,
    rotateGrant,
    removeGrant,
    addPartition,
    archivePartition,
    removePartition,
    addLedgerEntry,
    verifyLedgerEntry,
    removeLedgerEntry,
    addSession,
    completeSession,
    removeSession,
    addEntitlement,
    incrementUsage,
    removeEntitlement,
  };
}
