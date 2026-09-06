import { useRef, useState, type ChangeEvent } from 'react';
import { Image as ImageIcon, Plus, X } from 'lucide-react';
import { Button, Modal } from '@ds';
import type { SalesMonthlyStatsFeeAttachment } from '../../api/services/salesMonthlyStats';

interface FeeAttachmentUploaderProps {
  attachments?: SalesMonthlyStatsFeeAttachment[];
  onChange: (attachments: SalesMonthlyStatsFeeAttachment[]) => void;
  disabled?: boolean;
}

const MAX_ATTACHMENTS = 5;

async function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片解析失败'));
      img.onload = () => {
        const MAX_DIM = 1200;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(reader.result as string);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export function FeeAttachmentUploader({
  attachments = [],
  onChange,
  disabled = false
}: FeeAttachmentUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [previewItem, setPreviewItem] = useState<SalesMonthlyStatsFeeAttachment | null>(null);

  async function handleFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const newItems: SalesMonthlyStatsFeeAttachment[] = [];
      for (let i = 0; i < files.length; i++) {
        if (attachments.length + newItems.length >= MAX_ATTACHMENTS) break;
        const file = files[i];
        if (!file.type.startsWith('image/')) continue;
        const compressedUrl = await compressImage(file);
        newItems.push({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          url: compressedUrl
        });
      }
      if (newItems.length > 0) {
        onChange([...attachments, ...newItems]);
      }
    } catch (err) {
      console.error('上传凭证失败:', err);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  function handleRemove(id: string) {
    onChange(attachments.filter((item) => item.id !== id));
  }

  return (
    <div className="fee-attachment-uploader">
      <input
        accept="image/*"
        aria-label="上传费用凭证图片"
        className="fee-attachment-uploader__input"
        disabled={disabled || uploading || attachments.length >= MAX_ATTACHMENTS}
        multiple
        onChange={(e) => void handleFiles(e)}
        ref={inputRef}
        type="file"
      />

      {attachments.length === 0 ? (
        <Button
          disabled={disabled || uploading}
          leadingIcon={<ImageIcon aria-hidden size={14} />}
          onClick={() => inputRef.current?.click()}
          type="button"
          variant="secondary"
        >
          {uploading ? '正在处理' : '上传凭证图片'}
        </Button>
      ) : (
        <div className="fee-attachment-uploader__list">
          {attachments.map((item) => (
            <div className="fee-attachment-uploader__item" key={item.id}>
              <button
                aria-label={`查看凭证：${item.name}`}
                className="fee-attachment-uploader__thumb-btn"
                onClick={() => setPreviewItem(item)}
                title={`查看凭证：${item.name}`}
                type="button"
              >
                <img alt={item.name} className="fee-attachment-uploader__thumb" src={item.url} />
              </button>
              {!disabled ? (
                <button
                  aria-label={`移除 ${item.name}`}
                  className="fee-attachment-uploader__delete-btn"
                  onClick={() => handleRemove(item.id)}
                  title="移除此凭证"
                  type="button"
                >
                  <X aria-hidden size={12} />
                </button>
              ) : null}
            </div>
          ))}

          {!disabled && attachments.length < MAX_ATTACHMENTS ? (
            <button
              aria-label="继续添加凭证图片"
              className="fee-attachment-uploader__add-btn"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              title="添加更多凭证"
              type="button"
            >
              <Plus aria-hidden size={14} />
            </button>
          ) : null}
        </div>
      )}

      <Modal
        description={previewItem?.name ?? ''}
        onOpenChange={(open) => !open && setPreviewItem(null)}
        open={Boolean(previewItem)}
        title="查看费用凭证"
      >
        <div className="fee-attachment-uploader__preview-content ds-scrollarea">
          {previewItem ? (
            <img
              alt={previewItem.name}
              className="fee-attachment-uploader__preview-img"
              src={previewItem.url}
            />
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
