resource "aws_iam_role" "instance" {
  name               = "${var.project_name}-instance"
  assume_role_policy = data.aws_iam_policy_document.instance_trust.json

  tags = {
    Project = var.project_name
  }
}

data "aws_iam_policy_document" "instance_trust" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy_attachment" "instance_ssm" {
  role       = aws_iam_role.instance.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "instance_runtime" {
  name = "${var.project_name}-runtime"
  role = aws_iam_role.instance.id

  # App secrets are restricted to the Django key and pre-created Neon URL parameters.
  policy = data.aws_iam_policy_document.instance_runtime.json
}

data "aws_iam_policy_document" "instance_runtime" {
  statement {
    sid     = "ReadAppSecrets"
    actions = ["ssm:GetParameter"]
    resources = [
      aws_ssm_parameter.django_secret.arn,
      local.database_url_parameter_arn,
    ]
  }

  statement {
    sid = "WriteAppLogs"
    actions = [
      "logs:CreateLogStream",
      "logs:PutLogEvents",
    ]
    resources = ["${aws_cloudwatch_log_group.app.arn}:*"]
  }
}

resource "aws_iam_instance_profile" "demo" {
  name = "${var.project_name}-instance"
  role = aws_iam_role.instance.name
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/${var.project_name}/api"
  retention_in_days = var.app_log_retention_days

  tags = {
    Project = var.project_name
  }
}

resource "random_password" "django_secret" {
  length  = 50
  special = false
}

resource "aws_ssm_parameter" "django_secret" {
  name        = "/${var.project_name}/django-secret-key"
  description = "Django signing secret for the demo API."
  type        = "SecureString"
  value       = random_password.django_secret.result

  tags = {
    Project = var.project_name
  }
}

resource "aws_instance" "api" {
  ami                         = data.aws_ami.amazon_linux.id
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.public.id
  vpc_security_group_ids      = [aws_security_group.demo.id]
  iam_instance_profile        = aws_iam_instance_profile.demo.name
  associate_public_ip_address = true

  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    allowed_origin              = var.allowed_origin
    api_domain                  = var.api_domain
    aws_region                  = var.aws_region
    database_url_parameter_name = local.database_url_parameter_name
    log_group                   = aws_cloudwatch_log_group.app.name
    secret_name                 = aws_ssm_parameter.django_secret.name
    tls_email                   = var.tls_email
  })
  user_data_replace_on_change = true

  root_block_device {
    volume_type           = "gp3"
    volume_size           = 16
    encrypted             = true
    delete_on_termination = true
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  monitoring = false

  credit_specification {
    cpu_credits = "standard"
  }

  depends_on = [
    aws_route_table_association.public,
    aws_iam_role_policy_attachment.instance_ssm,
    aws_iam_role_policy.instance_runtime,
  ]

  tags = {
    Name    = "${var.project_name}-api"
    Project = var.project_name
  }
}
