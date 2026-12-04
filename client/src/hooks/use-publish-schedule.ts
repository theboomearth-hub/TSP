import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import type { PublishingConsent } from '@shared/publishing-consent';
import { track } from '@/lib/analytics-consent';
import { useAppTourReporter } from '@/components/app-tour';

export interface ScheduleResult {
  id: string;
  draftId: string;
  scheduledPublishAt: string;
  status: string;
  message: string;
}

export interface BulkScheduleResult {
  scheduled: string[];
  failed: string[];
  errors?: Record<string, { code: string; message: string; status: number }>;
  message: string;
}

export function usePublishSchedule() {
  const reportTour = useAppTourReporter();
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * `approve`: the confirmed revision, when "Require review" is on. Its approval is recorded right
   * before the schedule (one confirmation, not separate approval steps); a changed draft is refused.
   */
  const scheduleDraft = async (draftId: string, publishAt: Date, consent: PublishingConsent, platforms?: string[], approve?: { content: string; updatedAt: string }): Promise<ScheduleResult | null> => {
    setIsLoading(true);
    setError(null);
    
    try {
      if (approve) {
        const approval = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/approve-publishing`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(approve),
        });
        if (!approval.ok) {
          const data = await approval.json().catch(() => ({}));
          throw new Error(data.message || 'This draft changed. Review the current text and confirm again.');
        }
      }
      const response = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publishAt: publishAt.toISOString(), consent, ...(platforms?.length ? { platforms } : {}) }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to schedule draft');
      }

      const result = await response.json();
      reportTour?.("publishing-result", draftId, "scheduled");
      track('post_scheduled', { ...(platforms?.length ? { platform: platforms.join(',') } : {}) });
      toast({
        title: 'Success',
        description: result.message,
      });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      });
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const bulkSchedule = async (
    draftIds: string[],
    consents: Record<string, PublishingConsent>,
    publishAt?: Date,
    schedule?: Record<string, Date>
  ): Promise<BulkScheduleResult | null> => {
    setIsLoading(true);
    setError(null);

    try {
      const body: { draftIds: string[]; consents: Record<string, PublishingConsent>; publishAt?: string; schedule?: Record<string, string> } = { draftIds, consents };
      if (publishAt) body.publishAt = publishAt.toISOString();
      if (schedule) {
        body.schedule = Object.entries(schedule).reduce((acc, [id, date]) => {
          acc[id] = date.toISOString();
          return acc;
        }, {} as Record<string, string>);
      }

      const response = await fetch('/api/drafts/bulk-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to schedule drafts');
      }

      const result = await response.json();
      track("posts_scheduled", { count: result.scheduled.length, failed_count: result.failed.length });
      toast({
        title: 'Bulk Schedule Complete',
        description: result.message,
      });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      });
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const reschedule = async (draftId: string, publishAt: Date, consent: PublishingConsent): Promise<ScheduleResult | null> => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publishAt: publishAt.toISOString(), consent }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to reschedule draft');
      }

      const result = await response.json();
      toast({
        title: 'Success',
        description: result.message,
      });
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      });
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const cancelSchedule = async (draftId: string): Promise<boolean> => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/schedule`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to cancel schedule');
      }

      toast({
        title: 'Success',
        description: 'Schedule cancelled successfully',
      });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      });
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const publishNow = async (draftId: string, consent: PublishingConsent): Promise<{ jobId: string | null; status: string } | null> => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/drafts/${encodeURIComponent(draftId)}/publish-now`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ consent }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.message || 'Failed to publish draft');
      }

      const result = await response.json();
      toast({
        title: 'Success',
        description: result.message,
      });
      return { jobId: result.jobId, status: result.status };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      setError(message);
      toast({
        title: 'Error',
        description: message,
        variant: 'destructive',
      });
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    scheduleDraft,
    bulkSchedule,
    reschedule,
    cancelSchedule,
    publishNow,
    isLoading,
    error,
  };
}
