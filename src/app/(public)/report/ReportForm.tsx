"use client";

import { useActionState, useRef, useState, type ChangeEvent } from "react";
import {
  formatBytes,
  validatePublicPhotoSelection,
  type PublicUploadLimits,
  type PublicUploadResponse,
  type PublicUploadResponseItem,
} from "@/modules/attachments/public-upload";
import type { PublicReportFormField } from "@/modules/work-orders/public-report";
import { submitPublicReport } from "./actions";
import { INITIAL_PUBLIC_REPORT_FORM_STATE } from "./form-state";

type ReportFormValues = Record<PublicReportFormField, string>;

const INITIAL_VALUES: ReportFormValues = {
  contactName: "",
  contactPhone: "",
  storeName: "",
  serviceAddress: "",
  serialNo: "",
  productSeries: "",
  faultDescription: "",
  expectedVisitAt: "",
};

function photoTypeLabel(mimeType: string) {
  if (mimeType === "image/jpeg") return "JPEG";
  if (mimeType === "image/png") return "PNG";
  if (mimeType === "image/webp") return "WebP";
  return mimeType;
}

export function ReportForm({
  photoLimits,
  initialIdempotencyKey,
}: {
  photoLimits: PublicUploadLimits;
  initialIdempotencyKey: string;
}) {
  const [state, formAction, pending] = useActionState(submitPublicReport, INITIAL_PUBLIC_REPORT_FORM_STATE);
  const [idempotencyKey] = useState(initialIdempotencyKey);
  const [values, setValues] = useState<ReportFormValues>(INITIAL_VALUES);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadedPhotos, setUploadedPhotos] = useState<PublicUploadResponseItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const errors = state.fieldErrors;
  const selectionError = selectedFiles.length > 0 ? validatePublicPhotoSelection(selectedFiles, photoLimits) : null;

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const field = event.target.name as PublicReportFormField;
    const value = event.target.value;
    setValues((previous) => ({ ...previous, [field]: value }));
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    setSelectedFiles(Array.from(event.target.files ?? []));
    setUploadedPhotos([]);
    setUploadError(null);
    setUploadMessage(null);
  }

  async function handleUpload() {
    const validationError = validatePublicPhotoSelection(selectedFiles, photoLimits);
    if (validationError) {
      setUploadError(validationError);
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadMessage(null);
    try {
      const body = new FormData();
      for (const file of selectedFiles) {
        body.append("photos", file);
      }
      const response = await fetch("/api/v1/public/report/attachments", { method: "POST", body });
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const serverMessage = typeof payload === "object" && payload !== null
          && "error" in payload && typeof payload.error === "object" && payload.error !== null
          && "message" in payload.error && typeof payload.error.message === "string"
          ? payload.error.message
          : null;
        throw new Error(serverMessage ?? "照片上传失败，请稍后重试。");
      }
      const result = payload as PublicUploadResponse | null;
      if (!result || !Array.isArray(result.uploads)) {
        throw new Error("照片上传响应格式异常，请稍后重试。");
      }
      setUploadedPhotos(result.uploads);
      setSelectedFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setUploadMessage(`已上传 ${result.uploads.length} 张照片到私有暂存区；提交报修后将绑定到本次工单。`);
    } catch (error) {
      if (error instanceof TypeError) {
        setUploadError("网络异常，照片上传失败，请稍后重试。");
      } else if (error instanceof Error) {
        setUploadError(error.message);
      } else {
        setUploadError("照片上传失败，请稍后重试。");
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <form className="report-form" action={formAction} aria-label="自助收银机维修报修表单">
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {uploadedPhotos.map((photo) => (
        <input key={photo.uploadToken} type="hidden" name="uploadTokens" value={photo.uploadToken} />
      ))}
      <div className="report-fixed-type">
        <span className="report-fixed-label">工单类型</span>
        <strong>维修工单</strong>
        <span className="report-fixed-note">由系统固定，无需选择，也不能提交其他类型</span>
      </div>

      <label className="report-field">
        <span>联系人<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="contactName"
          value={values.contactName}
          onChange={handleChange}
          required
          maxLength={50}
          autoComplete="name"
          placeholder="请输入现场联系人姓名"
          aria-invalid={Boolean(errors.contactName)}
          aria-describedby={errors.contactName ? "report-contactName-error" : undefined}
        />
        {errors.contactName ? <span className="report-field-error" id="report-contactName-error">{errors.contactName}</span> : null}
      </label>

      <label className="report-field">
        <span>联系电话<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="contactPhone"
          value={values.contactPhone}
          onChange={handleChange}
          type="tel"
          inputMode="tel"
          required
          maxLength={32}
          autoComplete="tel"
          placeholder="请输入可联系到现场的电话"
          aria-invalid={Boolean(errors.contactPhone)}
          aria-describedby={errors.contactPhone ? "report-contactPhone-error" : undefined}
        />
        {errors.contactPhone ? <span className="report-field-error" id="report-contactPhone-error">{errors.contactPhone}</span> : null}
      </label>

      <label className="report-field">
        <span>门店名称<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="storeName"
          value={values.storeName}
          onChange={handleChange}
          required
          maxLength={100}
          autoComplete="organization"
          placeholder="请输入门店名称"
          aria-invalid={Boolean(errors.storeName)}
          aria-describedby={errors.storeName ? "report-storeName-error" : undefined}
        />
        {errors.storeName ? <span className="report-field-error" id="report-storeName-error">{errors.storeName}</span> : null}
      </label>

      <label className="report-field">
        <span>服务地址<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="serviceAddress"
          value={values.serviceAddress}
          onChange={handleChange}
          required
          maxLength={200}
          autoComplete="street-address"
          placeholder="请输入门店地址或现场服务地址"
          aria-invalid={Boolean(errors.serviceAddress)}
          aria-describedby={errors.serviceAddress ? "report-serviceAddress-error" : undefined}
        />
        {errors.serviceAddress ? <span className="report-field-error" id="report-serviceAddress-error">{errors.serviceAddress}</span> : null}
      </label>

      <label className="report-field">
        <span>设备 SN<span className="report-required" aria-hidden="true">*</span></span>
        <input
          name="serialNo"
          value={values.serialNo}
          onChange={handleChange}
          required
          maxLength={100}
          autoComplete="off"
          placeholder="请查看设备机身标签上的序列号 SN"
          aria-invalid={Boolean(errors.serialNo)}
          aria-describedby={errors.serialNo ? "report-serialNo-error" : "report-serialNo-hint"}
        />
        {errors.serialNo ? (
          <span className="report-field-error" id="report-serialNo-error">{errors.serialNo}</span>
        ) : (
          <span className="report-field-hint" id="report-serialNo-hint">请按设备标签原样填写，不要包含空格。</span>
        )}
      </label>

      <label className="report-field">
        <span>产品系列<span className="report-optional">（可选）</span></span>
        <input
          name="productSeries"
          value={values.productSeries}
          onChange={handleChange}
          maxLength={100}
          autoComplete="off"
          placeholder="不清楚可不填，客服会协助补齐"
          aria-invalid={Boolean(errors.productSeries)}
          aria-describedby={errors.productSeries ? "report-productSeries-error" : undefined}
        />
        {errors.productSeries ? <span className="report-field-error" id="report-productSeries-error">{errors.productSeries}</span> : null}
      </label>

      <label className="report-field report-field-wide">
        <span>故障描述<span className="report-required" aria-hidden="true">*</span></span>
        <textarea
          name="faultDescription"
          value={values.faultDescription}
          onChange={handleChange}
          required
          rows={5}
          maxLength={2000}
          placeholder="请描述故障现象、出现条件和已尝试的处理方式"
          aria-invalid={Boolean(errors.faultDescription)}
          aria-describedby={errors.faultDescription ? "report-faultDescription-error" : undefined}
        />
        {errors.faultDescription ? <span className="report-field-error" id="report-faultDescription-error">{errors.faultDescription}</span> : null}
      </label>

      <label className="report-field report-field-wide">
        <span>期望上门时间<span className="report-optional">（可选）</span></span>
        <input
          name="expectedVisitAt"
          value={values.expectedVisitAt}
          onChange={handleChange}
          type="datetime-local"
          aria-invalid={Boolean(errors.expectedVisitAt)}
          aria-describedby={errors.expectedVisitAt ? "report-expectedVisitAt-error" : "report-expectedVisitAt-hint"}
        />
        {errors.expectedVisitAt ? (
          <span className="report-field-error" id="report-expectedVisitAt-error">{errors.expectedVisitAt}</span>
        ) : (
          <span className="report-field-hint" id="report-expectedVisitAt-hint">如暂未确定可留空，由客服与您沟通确认。</span>
        )}
      </label>

      <fieldset className="report-photo-field report-field-wide">
        <legend>现场照片<span className="report-optional">（可选）</span></legend>
        <input
          ref={fileInputRef}
          id="report-photos"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          onChange={handlePhotoChange}
          aria-describedby="report-photo-hint"
        />
        <span className="report-field-hint" id="report-photo-hint">
          支持 JPEG、PNG、WebP，最多 {photoLimits.maxFiles} 张，单张不超过 {formatBytes(photoLimits.maxFileBytes)}。上传后会校验真实文件内容，照片仅进入私有暂存区，不提供公开链接。
        </span>
        {selectionError ? (
          <span className="report-field-error" role="alert">{selectionError}</span>
        ) : null}
        <div className="report-photo-actions">
          <button
            className="report-photo-upload"
            type="button"
            onClick={handleUpload}
            disabled={uploading || selectedFiles.length === 0 || Boolean(selectionError)}
          >
            {uploading ? "上传中..." : "上传所选照片"}
          </button>
          {selectedFiles.length > 0 && !selectionError ? (
            <span className="report-field-hint">已选择 {selectedFiles.length} 张，点击上传后才会发送；不上传也可以继续校验表单。</span>
          ) : null}
        </div>
        {uploadError ? <p className="report-upload-message is-error" role="alert">{uploadError}</p> : null}
        {uploadMessage ? <p className="report-upload-message is-success" role="status">{uploadMessage}</p> : null}
        {uploadedPhotos.length > 0 ? (
          <ul className="report-upload-list" aria-label="已上传的现场照片">
            {uploadedPhotos.map((photo, index) => (
              <li key={index}>
                {photo.originalName}（{photoTypeLabel(photo.mimeType)}，{formatBytes(photo.sizeBytes)}）
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>

      <p className="report-stage-note">
        提交后系统会按设备 SN 匹配启用中的设备档案；SN 未匹配也会先登记为待客服确认工单，不会自动创建或修改客户、门店和设备档案。
      </p>

      {state.message ? (
        <p className="report-form-message is-error" role="alert">
          {state.message}
        </p>
      ) : null}

      <div className="report-form-actions">
        <button className="report-submit" type="submit" disabled={pending}>
          {pending ? "提交中..." : "提交报修"}
        </button>
        <span className="report-field-hint">带 <span className="report-required" aria-hidden="true">*</span> 的项目为必填项。</span>
      </div>
    </form>
  );
}
