import { Router, type Response, type ErrorRequestHandler } from 'express';
import { z } from 'zod';
import {
  createHabit,
  changeHabit,
  present,
  localDay,
  streakQuery,
} from '../../core/habit/f06HabitStreakRepository.js';
import {
  buildCloudEvent,
  TenantResilienceController,
} from '../../core/prod/batch1Runtime.js';
import { streamSnapshot } from '../../core/prod/streamSnapshot.js';
import {
  createProdAuthGuard,
  type AuthenticatedProdRequest,
} from '../../middleware/prodAuthGuard.js';
export const standaloneWorkbench = true;
export const F06CreateHabitStreakSchema = z.strictObject({
  habit_name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(64).default('fitness'),
  timezone: z
    .string()
    .min(1)
    .max(80)
    .refine((zone) => {
      try {
        localDay(zone);
        return true;
      } catch {
        return false;
      }
    })
    .default('UTC'),
});
export const F06UpdateHabitStreakSchema = z
  .strictObject({
    expected_version: z.number().int().positive(),
    check_in: z.iso.date().optional(),
    undo: z.boolean().optional(),
    status: z.enum(['active', 'paused']).optional(),
  })
  .refine((v) => Boolean(v.check_in || v.status) && (!v.undo || !!v.check_in));
function fail(res: Response, status: number, code: string) {
  res
    .status(status)
    .json({ error: { code, message: code.replaceAll('_', ' ') } });
}
export function createF06HabitStreakRouter() {
  const router = Router();
  const resilience = new TenantResilienceController();
  const read = createProdAuthGuard({
    requiredRoles: ['viewer'],
    requireWriteAccess: false,
  });
  const write = createProdAuthGuard({
    requiredRoles: ['member'],
    requireWriteAccess: true,
  });
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.get('/healthz', read, (req: AuthenticatedProdRequest, res) => {
    const degraded = resilience.isTenantDegraded(req.prodPrincipal!.tenantId);
    res.json({
      feature: 'R14-F06',
      status: degraded ? 'degraded' : 'ok',
      degraded,
      schema: 'internal.core.v1',
    });
  });
  router.get('/streaks', read, async (req: AuthenticatedProdRequest, res) => {
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(200)
      .default(50)
      .safeParse(req.query.limit);
    if (!limit.success) return fail(res, 400, 'INVALID_LIMIT');
    const items = (
      await streakQuery(
        req.prodPrincipal!.tenantId,
        'SELECT * FROM public.r14_f06_habit_streaks WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC,id LIMIT $2',
        [limit.data]
      )
    ).map(present);
    res.json({ items, count: items.length });
  });
  router.post('/streaks', write, async (req: AuthenticatedProdRequest, res) => {
    const tenant = req.prodPrincipal!.tenantId;
    const parsed = F06CreateHabitStreakSchema.safeParse(req.body);
    const key = req.header('idempotency-key')?.trim();
    if (!parsed.success || !key || key.length > 255)
      return fail(res, 400, 'INVALID_HABIT_OR_KEY');
    if (resilience.isTenantDegraded(tenant))
      return fail(res, 503, 'SERVICE_DEGRADED');
    const result = await createHabit(tenant, key, parsed.data);
    if (!result) return fail(res, 409, 'KEY_CONFLICT');
    res.status(result.idempotent_replay ? 200 : 201).json({
      ...result,
      event: buildCloudEvent(
        'com.vitatalent.r14.habit_streaks_adaptive_coaching.v1',
        '/api/v2/habit-streaks',
        result.item.id,
        { version: result.item.version }
      ),
    });
  });
  async function load(req: AuthenticatedProdRequest, res: Response) {
    if (!z.uuid().safeParse(req.params.id).success) {
      fail(res, 400, 'INVALID_ID');
      return;
    }
    const [row] = await streakQuery(
      req.prodPrincipal!.tenantId,
      'SELECT * FROM public.r14_f06_habit_streaks WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL',
      [req.params.id]
    );
    if (!row) fail(res, 404, 'NOT_FOUND');
    return row;
  }
  router.get(
    '/streaks/:id',
    read,
    async (req: AuthenticatedProdRequest, res) => {
      const row = await load(req, res);
      if (row) res.json({ item: present(row) });
    }
  );
  router.get(
    '/streaks/:id/stream',
    read,
    async (req: AuthenticatedProdRequest, res) => {
      const row = await load(req, res);
      if (!row) return;
      const item = present(row);
      streamSnapshot(
        req,
        res,
        'f06',
        [item.id, item.version, item.today],
        [
          { event: 'habit.progress', data: item },
          { event: 'habit.done', data: { id: item.id } },
        ]
      );
    }
  );
  router.patch(
    '/streaks/:id',
    write,
    async (req: AuthenticatedProdRequest, res) => {
      const input = F06UpdateHabitStreakSchema.safeParse(req.body);
      if (!input.success) return fail(res, 400, 'INVALID_UPDATE');
      const row = await load(req, res);
      if (!row) return;
      const {
        expected_version,
        check_in,
        undo,
        status = row.status,
      } = input.data;
      if (expected_version !== row.version)
        return fail(res, 409, 'VERSION_CONFLICT');
      const days = new Set<string>(row.payload_json.days ?? []);
      if (check_in) {
        if (
          check_in > localDay(row.payload_json.timezone) ||
          status !== 'active'
        )
          return fail(res, 400, 'INVALID_CHECK_IN');
        if (undo) days.delete(check_in);
        else days.add(check_in);
      }
      const item = await changeHabit(row, [...days].sort(), status);
      if (!item) return fail(res, 409, 'VERSION_CONFLICT');
      res.json({ item });
    }
  );
  router.delete(
    '/streaks/:id',
    write,
    async (req: AuthenticatedProdRequest, res) => {
      const row = await load(req, res);
      if (!row) return;
      const deleted = await streakQuery(
        row.tenant_id,
        'UPDATE public.r14_f06_habit_streaks SET deleted_at=now(),version=version+1,updated_at=now() WHERE tenant_id=$1 AND id=$2 AND version=$3 AND deleted_at IS NULL RETURNING *',
        [row.id, row.version]
      );
      if (!deleted.length) return fail(res, 409, 'VERSION_CONFLICT');
      res.json({ deleted: true });
    }
  );
  const unavailable: ErrorRequestHandler = (
    error: unknown,
    _req,
    res,
    next
  ) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    res.setHeader('Retry-After', '5');
    fail(res, 503, 'HABIT_STORAGE_UNAVAILABLE');
  };
  router.use(unavailable);
  return router;
}
export default createF06HabitStreakRouter();
