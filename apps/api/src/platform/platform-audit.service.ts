import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import type { PlatformAdminPrincipal } from './platform-auth.service';

/** What the platform team can do; the audit log stores these as text. */
export type PlatformAction =
  | 'admin.login'
  | 'admin.created'
  | 'admin.status_changed'
  | 'admin.password_reset'
  | 'admin.password_changed'
  | 'restaurant.created'
  | 'restaurant.status_changed'
  | 'restaurant.owner_contact_updated'
  | 'restaurant.feature_changed'
  | 'restaurant.exclusive_design_updated'
  | 'restaurant.package_changed'
  | 'restaurant.menu_link_changed'
  | 'package.created'
  | 'package.updated'
  | 'package.deleted'
  | 'platform.public_settings_updated'
  | 'platform.trial_settings_updated'
  | 'platform.active_trials_adjusted'
  | 'platform.ai_settings_updated'
  | 'platform.ai_key_added'
  | 'platform.ai_key_updated'
  | 'platform.ai_key_deleted'
  | 'platform.demo_created'
  | 'platform.demo_extended'
  | 'platform.demo_link_regenerated'
  | 'platform.demo_removed'
  | 'platform.food_image_uploaded'
  | 'platform.food_image_imported'
  | 'platform.food_image_reviewed'
  | 'platform.food_images_bulk_updated'
  | 'platform.food_image_metadata_updated'
  | 'platform.food_images_taxonomy_migrated'
  | 'platform.food_image_deleted'
  | 'platform.food_image_storage_cleanup_completed'
  | 'platform.food_images_approved_published'
  | 'platform.food_images_bulk_archived'
  | 'platform.food_images_bulk_restored'
  | 'platform.food_images_published'
  | 'platform.food_image_archived'
  | 'platform.food_image_restored'
  | 'platform.food_tag_created'
  | 'platform.food_tag_updated'
  | 'restaurant.country_changed'
  | 'subscription.created'
  | 'trial.created'
  | 'trial.updated'
  | 'subscription.cancelled'
  | 'contract.reopened'
  | 'contract.draft_saved'
  | 'contract.issued'
  | 'contract.signing_asset_updated'
  | 'payment.recorded'
  | 'payment.voided'
  | 'restaurant.auto_suspended'
  | 'restaurant.auto_reactivated'
  | 'subscription_request.created'
  | 'subscription_request.status_changed'
  // Owner onboarding wizard (PROPOSED). Autosave edits are not audited one by one: the case row keeps
  // `updatedByAdminId` / `updatedAt`. Details never carry a password or the owner's phone.
  | 'onboarding.created'
  | 'onboarding.submitted_for_review'
  | 'onboarding.cancelled'
  | 'onboarding.archived'
  | 'onboarding.restored'
  | 'onboarding.provisioning_started'
  | 'onboarding.restaurant_provisioned'
  | 'onboarding.menu_published'
  | 'onboarding.menu_image_staged'
  | 'onboarding.menu_image_removed'
  | 'onboarding.menu_image_recovered'
  | 'onboarding.import_granted'
  | 'onboarding.import_grant_revoked'
  | 'onboarding.import_staged'
  | 'onboarding.import_reviewed'
  | 'onboarding.legacy_draft_recovered'
  | 'onboarding.import_discarded'
  // Branding (logo / cover) staging and attach. Details never carry a file name, path, URL or bytes.
  | 'onboarding.branding_staged'
  | 'onboarding.branding_removed'
  | 'onboarding.branding_attached'
  | 'onboarding.branding_expired'
  | 'onboarding.failed'
  | 'onboarding.ready'
  | 'onboarding.demo_provisioned'
  | 'onboarding.delivered'
  | 'onboarding.lead_transitioned';

/** The audit actor of work the platform does by itself (the hourly subscription check). */
export const SYSTEM_ACTOR = null;

export interface AuditEntryView {
  id: string;
  action: string;
  adminEmail: string;
  restaurantId: string | null;
  restaurantName: string | null;
  details: unknown;
  createdAt: string;
}

/** The platform team's own history: who did what to which Restaurant, and when. */
@Injectable()
export class PlatformAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: {
      /** The administrator who acted, or `SYSTEM_ACTOR` (null) for the platform itself. */
      admin: Pick<PlatformAdminPrincipal, 'adminId' | 'email'> | null;
      /** Who acted when it was not an administrator (a restaurant User's e-mail); default `system`. */
      actorEmail?: string;
      action: PlatformAction;
      restaurant?: { id: string; name: string } | null;
      details?: Prisma.InputJsonObject;
    },
    db: Pick<Prisma.TransactionClient, 'platformAuditLog'> = this.prisma,
  ): Promise<void> {
    await db.platformAuditLog.create({
      data: {
        adminId: input.admin?.adminId ?? null,
        adminEmail: input.admin?.email ?? input.actorEmail ?? 'system',
        action: input.action,
        restaurantId: input.restaurant?.id ?? null,
        restaurantName: input.restaurant?.name ?? null,
        details: input.details ?? {},
      },
    });
  }

  async recent(input: {
    restaurantId?: string;
    limit: number;
  }): Promise<AuditEntryView[]> {
    const rows = await this.prisma.platformAuditLog.findMany({
      where: input.restaurantId ? { restaurantId: input.restaurantId } : {},
      orderBy: { createdAt: 'desc' },
      take: input.limit,
    });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      adminEmail: row.adminEmail,
      restaurantId: row.restaurantId,
      restaurantName: row.restaurantName,
      details: row.details,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
