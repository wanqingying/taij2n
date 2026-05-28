package com.example.userapi.interceptor;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.util.ContentCachingRequestWrapper;
import org.springframework.web.util.ContentCachingResponseWrapper;

import java.nio.charset.StandardCharsets;

@Component
public class ApiLoggingInterceptor implements HandlerInterceptor {

    private static final Logger log = LoggerFactory.getLogger(ApiLoggingInterceptor.class);

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        // 记录请求开始时间，供 afterCompletion 计算耗时
        request.setAttribute("_startTime", System.currentTimeMillis());
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response,
                                Object handler, Exception ex) {
        long cost = System.currentTimeMillis() - (long) request.getAttribute("_startTime");

        // 读取请求体（需要 ContentCachingRequestWrapper）
        String reqBody = "";
        if (request instanceof ContentCachingRequestWrapper wrapper) {
            byte[] buf = wrapper.getContentAsByteArray();
            if (buf.length > 0) {
                reqBody = new String(buf, StandardCharsets.UTF_8);
            }
        }

        // 读取响应体
        String respBody = "";
        if (response instanceof ContentCachingResponseWrapper wrapper) {
            byte[] buf = wrapper.getContentAsByteArray();
            if (buf.length > 0) {
                respBody = new String(buf, StandardCharsets.UTF_8);
            }
        }

        log.info("[API] {} {} | query={} | body={} | status={} | resp={} | cost={}ms",
                request.getMethod(),
                request.getRequestURI(),
                request.getQueryString(),
                reqBody,
                response.getStatus(),
                respBody,
                cost);
    }
}
