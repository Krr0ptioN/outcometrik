from uuid import UUID

from django.http import Http404
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .serializers import JobStatusSerializer
from .services import job_for_owner


class JobStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, job_id: UUID):
        job = job_for_owner(job_id, request.user)
        if job is None:
            raise Http404
        response = Response(JobStatusSerializer(job).data)
        response["Cache-Control"] = "no-store"
        return response
