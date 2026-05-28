package com.example.userapi.config;

import com.example.userapi.interceptor.ApiLoggingInterceptor;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.util.ContentCachingRequestWrapper;
import org.springframework.web.util.ContentCachingResponseWrapper;

import java.io.IOException;

@Configuration
@RequiredArgsConstructor
public class WebConfig implements WebMvcConfigurer {

    private final ApiLoggingInterceptor apiLoggingInterceptor;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(apiLoggingInterceptor).addPathPatterns("/**");
    }

    // 将 Request/Response 包装为可缓存版本，供拦截器读取 body
    @Bean
    public FilterRegistrationBean<OncePerRequestFilter> cachingFilter() {
        FilterRegistrationBean<OncePerRequestFilter> bean = new FilterRegistrationBean<>();
        bean.setFilter(new OncePerRequestFilter() {
            @Override
            protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                            FilterChain chain) throws ServletException, IOException {
                // Spring Boot 4.x ContentCachingRequestWrapper 需要指定缓冲大小（字节）
                ContentCachingRequestWrapper reqWrapper = new ContentCachingRequestWrapper(request, 10240);
                ContentCachingResponseWrapper respWrapper = new ContentCachingResponseWrapper(response);
                chain.doFilter(reqWrapper, respWrapper);
                respWrapper.copyBodyToResponse(); // 必须：将响应体回写给客户端
            }
        });
        bean.addUrlPatterns("/*");
        bean.setOrder(1);
        return bean;
    }
}
