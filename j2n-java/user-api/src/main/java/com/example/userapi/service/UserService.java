package com.example.userapi.service;

import com.example.userapi.dto.CreateUserRequest;
import com.example.userapi.dto.UpdateUserRequest;
import com.example.userapi.entity.User;
import com.example.userapi.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.CachePut;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

@Service
@RequiredArgsConstructor
public class UserService {

    private final UserRepository userRepository;

    public List<User> findAll() {
        return userRepository.findAll();
    }

    // 按 ID 查询，结果写入 Redis 缓存
    @Cacheable(value = "users", key = "#id")
    public User findById(Long id) {
        return userRepository.findById(id)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在: " + id));
    }

    public User create(CreateUserRequest req) {
        if (userRepository.existsByUsername(req.getUsername())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "用户名已存在: " + req.getUsername());
        }
        if (userRepository.existsByEmail(req.getEmail())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "邮箱已存在: " + req.getEmail());
        }

        User user = new User();
        user.setUsername(req.getUsername());
        user.setEmail(req.getEmail());
        // 实际生产应使用 BCrypt，这里演示直接存储
        user.setPasswordHash(req.getPassword());
        user.setFullName(req.getFullName());
        user.setPhone(req.getPhone());
        user.setAge(req.getAge());
        user.setAvatarUrl(req.getAvatarUrl());
        return userRepository.save(user);
    }

    // 更新后刷新 Redis 缓存
    @CachePut(value = "users", key = "#id")
    public User update(Long id, UpdateUserRequest req) {
        User user = findById(id);
        if (req.getFullName() != null)  user.setFullName(req.getFullName());
        if (req.getPhone() != null)     user.setPhone(req.getPhone());
        if (req.getAge() != null)       user.setAge(req.getAge());
        if (req.getAvatarUrl() != null) user.setAvatarUrl(req.getAvatarUrl());
        if (req.getIsActive() != null)  user.setIsActive(req.getIsActive());
        return userRepository.save(user);
    }

    // 删除时清除 Redis 缓存
    @CacheEvict(value = "users", key = "#id")
    public void delete(Long id) {
        if (!userRepository.existsById(id)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在: " + id);
        }
        userRepository.deleteById(id);
    }
}
