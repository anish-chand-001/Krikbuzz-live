variable "aws_region" {
  type        = string
  description = "Primary ECS region (eu-central-1 co-located with Supabase Frankfurt)"
  default     = "eu-central-1"
}

variable "s3_region" {
  type        = string
  description = "Existing S3 bucket region (do not move existing krikbuzz bucket)"
  default     = "ap-southeast-2"
}

variable "app_url" {
  type        = string
  description = "Public HTTPS app URL (e.g. https://krikbuzz.example.com)"
}

variable "ws_url" {
  type        = string
  description = "Public WSS endpoint (e.g. wss://krikbuzz.example.com/ws)"
}

variable "acm_certificate_arn" {
  type        = string
  description = "Optional ACM TLS cert ARN in eu-central-1 for HTTPS/WSS"
  default     = ""
}
