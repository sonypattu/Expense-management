import { Router } from 'express';
import { Types } from 'mongoose';
import { authOf, requireAuth, tenant } from '../../middleware/auth';
import { AppError } from '../../middleware/errors';
import { idParam } from '../../middleware/validate';
import { Notification } from '../../models';

export function notificationsRouter(jwtSecret: string): Router {
  const router = Router();
  router.use('/notifications', requireAuth(jwtSecret));

  /** Latest 30 notifications for the signed-in user, plus the unread count. */
  router.get('/notifications', async (req, res) => {
    const filter = { ...tenant(req), userId: new Types.ObjectId(authOf(req).userId) };
    const [items, unread] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).limit(30).lean(),
      Notification.countDocuments({ ...filter, readAt: null }),
    ]);
    res.json({
      unread,
      items: items.map((n) => ({
        id: String(n._id),
        type: n.type,
        title: n.title,
        body: n.body ?? '',
        link: n.link ?? null,
        read: !!n.readAt,
        createdAt: n.createdAt,
      })),
    });
  });

  router.post('/notifications/:id/read', async (req, res) => {
    const result = await Notification.updateOne(
      { _id: idParam(req.params.id), ...tenant(req), userId: new Types.ObjectId(authOf(req).userId) },
      { $set: { readAt: new Date() } },
    );
    if (result.matchedCount === 0) throw new AppError(404, 'NOT_FOUND', 'Notification not found');
    res.status(204).end();
  });

  router.post('/notifications/read-all', async (req, res) => {
    await Notification.updateMany({ ...tenant(req), userId: new Types.ObjectId(authOf(req).userId), readAt: null }, { $set: { readAt: new Date() } });
    res.status(204).end();
  });

  return router;
}
