import { useEffect, useId, useRef, useState } from 'react';
import { ActionGroup, Button, FeedbackNotice, LoadingState, Modal } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { ApiError } from '../../api/client';
import { deletePlatformShop, getPlatformShopDeletionCheck, type PlatformShopRecord } from '../../api/services/platformShops';

type Props = {
  shop: Pick<PlatformShopRecord, 'id' | 'shop' | 'status'>;
  onClose: () => void;
  onDeleted: (shop: PlatformShopRecord) => void;
};

export function PlatformShopDeleteDialog({ shop, onClose, onDeleted }: Props) {
  const hard = shop.status === '已归档' || shop.status === 'archived';
  const [check, setCheck] = useState<'loading' | 'ready' | 'blocked' | 'error'>(hard ? 'loading' : 'ready');
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const cancelId = useId();
  const title = hard ? '永久删除店铺' : '归档店铺';

  useEffect(() => {
    // Retrying removes the retry control when the check succeeds. Keep keyboard focus
    // inside the dialog instead of leaving it on the document body.
    if (document.activeElement === document.body) document.getElementById(cancelId)?.focus();
  }, [cancelId, check]);

  useEffect(() => {
    if (!hard) return;
    let active = true;
    setCheck('loading');
    setError('');
    void getPlatformShopDeletionCheck(shop.id).then(({ data }) => {
      if (!active) return;
      if (data.id === shop.id && (data.status === '已归档' || data.status === 'archived') && data.canHardDelete === true && data.hasReferences === false) {
        setCheck('ready');
      } else {
        setCheck('blocked');
        setError(data.hasReferences
          ? '该店铺仍有业务引用，请保持归档状态，不能永久删除。'
          : '店铺状态已发生变化，请关闭窗口并刷新列表后重试。');
      }
    }).catch((cause: unknown) => {
      if (!active) return;
      setCheck('error');
      setError(getApiErrorMessage(cause, '暂时无法检查店铺引用，请重试。'));
    });
    return () => { active = false; };
  }, [hard, retry, shop.id]);

  async function confirmDeletion() {
    if (check !== 'ready' || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      const { data } = await deletePlatformShop(shop.id, { hard });
      onDeleted(data);
    } catch (cause) {
      setError(cause instanceof ApiError && cause.code === 'PLATFORM_SHOP_HAS_REFERENCES'
        ? '该店铺仍有业务引用，请保持归档状态，不能永久删除。'
        : cause instanceof ApiError && cause.code === 'PLATFORM_SHOP_ARCHIVE_REQUIRED'
          ? '店铺当前未归档，请关闭窗口并刷新列表，先归档后再操作。'
          : getApiErrorMessage(cause, `店铺 ${shop.shop} 删除失败，请检查后重试。`));
      // A previously successful check can become stale; require another check before retrying.
      if (hard) setCheck('error');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <Modal open title={title} closeOnBackdrop={!submitting} closeOnEscape={!submitting} onOpenChange={(open) => { if (!open && !submitting) onClose(); }}>
      <h2>{title}</h2>
      <p>{hard
        ? `二次确认后将永久删除 ${shop.shop} 及其店铺匹配编码；仅已归档且无业务引用的店铺允许执行此操作。`
        : `归档后 ${shop.shop} 会保留历史资料和业务引用，不会物理删除，也不再参与新的销售导入和历史货品映射。`}</p>
      {check === 'loading' ? <LoadingState label="正在检查店铺引用" /> : null}
      {error ? <FeedbackNotice tone={check === 'blocked' ? 'warning' : 'error'}>{error}</FeedbackNotice> : null}
      <ActionGroup>
        <Button id={cancelId} disabled={submitting} onClick={onClose}>取消</Button>
        {hard && (check === 'error' || check === 'blocked') ? <Button onClick={() => setRetry((value) => value + 1)}>重新检查</Button> : null}
        <Button variant="danger" disabled={check !== 'ready' || submitting} loading={submitting} onClick={() => void confirmDeletion()}>{title}</Button>
      </ActionGroup>
    </Modal>
  );
}
