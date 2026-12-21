# Controlled failures for the manual or release demo only. Not collected by default.
import pytest


@pytest.mark.parametrize('request_id', [123, 456])
def test_request_times_out(request_id):
    raise RuntimeError(f'Upstream timeout: request_id={request_id}')


def test_validates_response_schema():
    raise TypeError('Invalid response schema: items must be an array')


def test_reads_a_valid_response():
    assert len([1, 2]) == 2


@pytest.mark.skip(reason='Optional service disabled')
def test_uses_the_optional_service():
    pass
